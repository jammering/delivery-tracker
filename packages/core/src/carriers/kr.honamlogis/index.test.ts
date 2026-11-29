import { describe, expect, test } from "@jest/globals";
import { HonamLogis } from ".";
import { type Carrier, type TrackInfo, TrackEventStatusCode } from "../../core";
import { NotFoundError } from "../../core/errors";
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
  const carrier = new HonamLogis();
  const fetcher = new StubUpstreamFetcher(carrier, body);
  await carrier.init({ upstreamFetcher: fetcher });
  return {
    trackInfo: carrier.track({ trackingNumber: "123456789012" }),
    fetcher,
  };
}

describe("kr.honamlogis", () => {
  test("posts to the Woori Logis domain and reads TRACKING_DTL", async () => {
    // The events follow the schema of the old domain.
    const { trackInfo, fetcher } = await track({
      MSG_ID: "0000",
      ODS0_TOTAL: 1,
      ODS0: [
        {
          TRACKING_DTL: [
            {
              SCAN_DM: "20261127181000",
              SCANGB_NM: "집하입고",
              SCAN_USER_NM: "광주",
            },
            {
              SCAN_DM: "20261128090000",
              SCANGB_NM: "배송출발",
              SCAN_USER_NM: "목포",
            },
            {
              SCAN_DM: "20261128143000",
              SCANGB_NM: "배송완료",
              SCAN_USER_NM: "목포",
            },
          ],
        },
      ],
    });

    const info = await trackInfo;
    expect(fetcher.requests).toHaveLength(1);
    const { url, init } = fetcher.requests[0];
    expect(url).toBe("http://www.woorilogis.co.kr/tracking_number.php");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe("SLIP_BARCD=123456789012");
    expect(new Headers(init?.headers).get("user-agent")).toContain(
      "Mozilla/5.0"
    );

    expect(info.events.map((event) => event.status.code)).toEqual([
      TrackEventStatusCode.InTransit,
      TrackEventStatusCode.OutForDelivery,
      TrackEventStatusCode.Delivered,
    ]);
    expect(info.events[2].time?.toISO()).toBe("2026-11-28T14:30:00.000+09:00");
  });

  test("throws NotFoundError for a wrong tracking number", async () => {
    // The answer to a fake tracking number (2026-11-29)
    const { trackInfo } = await track({
      MSG_ID: "0000",
      ODS0_TOTAL: 0,
      ODS0: [],
    });

    await expect(trackInfo).rejects.toBeInstanceOf(NotFoundError);
  });
});
