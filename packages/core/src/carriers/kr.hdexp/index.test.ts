import { describe, expect, test } from "@jest/globals";
import { HapdongExpress } from ".";
import { type Carrier, type TrackInfo, TrackEventStatusCode } from "../../core";
import { NotFoundError } from "../../core/errors";
import { CarrierUpstreamFetcher } from "../../carrier-upstream-fetcher";

class StubUpstreamFetcher extends CarrierUpstreamFetcher {
  public readonly requestedUrls: string[] = [];

  constructor(carrier: Carrier, private readonly body: unknown) {
    super({ carrier });
  }

  public async fetch(input: RequestInfo | URL): Promise<Response> {
    this.requestedUrls.push(
      input instanceof Request ? input.url : input.toString()
    );
    return new Response(JSON.stringify(this.body), {
      headers: { "content-type": "application/json;charset=utf-8" },
    });
  }
}

async function track(
  body: unknown
): Promise<{ trackInfo: Promise<TrackInfo>; fetcher: StubUpstreamFetcher }> {
  const carrier = new HapdongExpress();
  const fetcher = new StubUpstreamFetcher(carrier, body);
  await carrier.init({ upstreamFetcher: fetcher });
  return {
    trackInfo: carrier.track({ trackingNumber: "4011123456" }),
    fetcher,
  };
}

describe("kr.hdexp", () => {
  test("parses scans and treats 인수확인 as delivered", async () => {
    const { trackInfo, fetcher } = await track({
      result: "suc",
      data: {
        prodCode: "4011123456",
        scanList: [
          {
            scanDt: "2025-03-03 18:02:10",
            scanTypeNm: "접수",
            strtPointNm: "서울영업소",
          },
          {
            scanDt: "2025-03-04 03:10:00.0",
            scanTypeNm: "터미널",
            strtPointNm: "대전터미널",
          },
          {
            scanDt: "2025-03-04 09:30:00",
            scanTypeNm: "배송중",
            strtPointNm: "부산영업소",
          },
          {
            scanDt: "2025-03-04 14:23:11",
            scanTypeNm: "인수확인",
            strtPointNm: "부산영업소",
          },
        ],
        signAttchFiles: [],
      },
    });

    const info = await trackInfo;
    expect(fetcher.requestedUrls).toEqual([
      "https://hdexp.co.kr/new/delivery_search_proc.do?barcode=4011123456",
    ]);
    expect(info.events.map((event) => event.status.code)).toEqual([
      TrackEventStatusCode.AtPickup,
      TrackEventStatusCode.InTransit,
      TrackEventStatusCode.OutForDelivery,
      TrackEventStatusCode.Delivered,
    ]);
    const delivered = info.events[3];
    expect(delivered.time?.toISO()).toBe("2025-03-04T14:23:11.000+09:00");
    expect(delivered.location?.name).toBe("부산영업소");
    expect(info.events[1].time?.toISO()).toBe("2025-03-04T03:10:00.000+09:00");
  });

  test("orders scans from oldest to newest", async () => {
    const { trackInfo } = await track({
      result: "suc",
      data: {
        scanList: [
          { scanDt: "2025-03-04 09:30:00", scanTypeNm: "배송중" },
          { scanDt: "2025-03-03 18:02:10", scanTypeNm: "접수" },
        ],
      },
    });

    const info = await trackInfo;
    expect(info.events.map((event) => event.status.name)).toEqual([
      "접수",
      "배송중",
    ]);
  });

  test("keeps unknown statuses as UNKNOWN", async () => {
    const { trackInfo } = await track({
      result: "suc",
      data: {
        scanList: [{ scanDt: "2025-03-04 09:30:00", scanTypeNm: "반송" }],
      },
    });

    const info = await trackInfo;
    expect(info.events[0].status.code).toBe(TrackEventStatusCode.Unknown);
  });

  test("throws NotFoundError when the carrier answers fail", async () => {
    const { trackInfo } = await track({ result: "fail", searchVO: {} });

    await expect(trackInfo).rejects.toBeInstanceOf(NotFoundError);
  });
});
