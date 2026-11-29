import { describe, expect, test } from "@jest/globals";
import { IlyangLogis } from ".";
import { type Carrier, type TrackInfo, TrackEventStatusCode } from "../../core";
import {
  BadRequestError,
  InternalError,
  NotFoundError,
} from "../../core/errors";
import { CarrierUpstreamFetcher } from "../../carrier-upstream-fetcher";

class StubUpstreamFetcher extends CarrierUpstreamFetcher {
  public readonly requests: Array<{ url: string; init?: RequestInit }> = [];

  constructor(carrier: Carrier, private readonly body: unknown) {
    super({ carrier });
  }

  public async fetch(
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> {
    this.requests.push({
      url: input instanceof Request ? input.url : input.toString(),
      init,
    });
    return new Response(JSON.stringify(this.body), {
      headers: { "content-type": "application/json;charset=UTF-8" },
    });
  }
}

async function track(
  body: unknown
): Promise<{ trackInfo: Promise<TrackInfo>; fetcher: StubUpstreamFetcher }> {
  const carrier = new IlyangLogis();
  const fetcher = new StubUpstreamFetcher(carrier, body);
  await carrier.init({ upstreamFetcher: fetcher });
  return {
    trackInfo: carrier.track({ trackingNumber: "1234567890" }),
    fetcher,
  };
}

// Modeled on the answer to a fake tracking number (2026-11-29). The events
// follow the schema from before the site redesign.
function response(row: Record<string, unknown>): unknown {
  return {
    res: "success",
    msg: "",
    auth: "",
    resultCode: "0",
    result: {
      returnCode: "R0",
      returnDesc: "정상",
      successCount: 1,
      totalCount: 1,
    },
    rows: [row],
  };
}

describe("kr.ilyanglogis", () => {
  test("posts the form to the new endpoint and reads rows[0].tracking", async () => {
    const { trackInfo, fetcher } = await track(
      response({
        resultCode: "0",
        lastTrackingDesc: "배달완료",
        resultDesc: "",
        tracking: [
          {
            actDate: "20261127",
            actTime: "1810",
            chkPointDesc: "발송사무소 인수",
            stationName: "서울",
            stationTel: "02-000-0000",
          },
          {
            actDate: "20261128",
            actTime: "0310",
            chkPointDesc: "배송경유지 출고",
            stationName: "대전",
            stationTel: "042-000-0000",
          },
          {
            actDate: "20261128",
            actTime: "0900",
            chkPointDesc: "직원 배송중",
            stationName: "부산",
            stationTel: "051-000-0000",
          },
          {
            actDate: "20261128",
            actTime: "1430",
            chkPointDesc: "배달완료",
            stationName: "부산",
            stationTel: "051-000-0000",
          },
        ],
      })
    );

    const info = await trackInfo;
    expect(fetcher.requests).toHaveLength(1);
    const { url, init } = fetcher.requests[0];
    expect(url).toBe(
      "https://www.ilyanglogis.co.kr/tracking/trackingByDeliNo.do"
    );
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe("trackingType=0&blNum=1234567890");
    const headers = new Headers(init?.headers);
    expect(headers.get("content-type")).toContain(
      "application/x-www-form-urlencoded"
    );
    expect(headers.get("user-agent")).toContain("Mozilla/5.0");

    expect(info.events.map((event) => event.status.code)).toEqual([
      TrackEventStatusCode.AtPickup,
      TrackEventStatusCode.InTransit,
      TrackEventStatusCode.OutForDelivery,
      TrackEventStatusCode.Delivered,
    ]);
    expect(info.events[3].time?.toISO()).toBe("2026-11-28T14:30:00.000+09:00");
    expect(info.sender).toBeNull();
    expect(info.recipient).toBeNull();
  });

  test("throws BadRequestError for a wrong tracking number", async () => {
    const { trackInfo } = await track(
      response({
        resultCode: "E",
        lastTrackingDesc: "",
        resultDesc: "잘못된 운송장 번호",
        ilyErrorType: "E6",
        tracking: null,
      })
    );

    await expect(trackInfo).rejects.toBeInstanceOf(BadRequestError);
    await expect(trackInfo).rejects.toThrow("잘못된 운송장 번호");
  });

  test("throws NotFoundError while the parcel is not registered yet", async () => {
    const { trackInfo } = await track(
      response({
        lastTrackingDesc: "미 접수된 물품입니다.",
        resultDesc: "",
        tracking: null,
      })
    );

    await expect(trackInfo).rejects.toBeInstanceOf(NotFoundError);
  });

  test("throws InternalError when the carrier reports an error", async () => {
    const { trackInfo } = await track({
      result: { returnCode: "R9", returnDesc: "시스템 오류" },
      rows: [],
    });

    await expect(trackInfo).rejects.toBeInstanceOf(InternalError);
  });

  test("throws InternalError for the old response shape", async () => {
    const { trackInfo } = await track({
      resultAPI: {
        head: { returnCode: "R0", returnDesc: "정상" },
        body: { resultList: [] },
      },
      resultCode: "0",
      resultMsg: "",
    });

    await expect(trackInfo).rejects.toBeInstanceOf(InternalError);
  });
});
