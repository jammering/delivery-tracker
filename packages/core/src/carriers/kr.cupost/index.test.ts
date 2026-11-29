import { describe, expect, test } from "@jest/globals";
import { CUPost } from ".";
import {
  Carrier,
  type CarrierTrackInput,
  type TrackInfo,
  TrackEventStatusCode,
} from "../../core";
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

class StubLocalCarrier extends Carrier {
  readonly carrierId = "kr.cjlogistics";
  public readonly trackedNumbers: string[] = [];

  public async track(input: CarrierTrackInput): Promise<TrackInfo> {
    this.trackedNumbers.push(input.trackingNumber);
    return {
      events: [],
      sender: null,
      recipient: null,
      carrierSpecificData: new Map(),
    };
  }
}

async function track(body: unknown): Promise<{
  trackInfo: Promise<TrackInfo>;
  fetcher: StubUpstreamFetcher;
  localCarrier: StubLocalCarrier;
}> {
  const localCarrier = new StubLocalCarrier();
  const carrier = new CUPost(localCarrier);
  const fetcher = new StubUpstreamFetcher(carrier, body);
  await carrier.init({ upstreamFetcher: fetcher });
  return {
    trackInfo: carrier.track({ trackingNumber: "123456789012" }),
    fetcher,
    localCarrier,
  };
}

const STORE_STEPS = [
  { icon: "receipt", code: "1", name: "접수완료" },
  { icon: "collect", code: "2", name: "택배수거" },
  { icon: "start", code: "3", name: "이동중" },
  { icon: "in", code: "4", name: "점포도착" },
  { icon: "complete", code: "5", name: "수령완료" },
];

// Modeled on the allResultJson answer (2026-11-29). The names, store and
// address values are made up.
function result(overrides: Record<string, unknown>): unknown {
  return {
    result: {
      kind: "",
      invoiceNo: "123456789012",
      accDate: "2026-11-27",
      accTime: "18:10",
      stepCode: "1",
      payYn: "Y",
      paySp: "",
      goodsName: "잡화",
      receiverName: "홍*동",
      senderName: "김*수",
      senderAddRowYn: "N",
      storeName: "",
      senderStoreName: "시험점",
      receiverStoreName: "받는시험점",
      receiverStoreAddr: "시험시 시험구 시험로 1",
      receiverStoreDetailAddr: "1층",
      intCode: "",
      invoiceInt: "0",
      transCd: "",
      transOrdNo: "",
      reserveType: "",
      kindCode: "store",
      kindName: "CU반값택배",
      stepName: "접수완료",
      stepList: STORE_STEPS,
      detailList: [],
      ...overrides,
    },
  };
}

function detail(
  strDate: string,
  strTime: string,
  statName: string
): Record<string, string> {
  return {
    strDate,
    strTime,
    statName,
    procName: "받는시험점",
    procTel: "02-000-0000",
    addMsg: "고객님의 상품이 도착하였어요",
  };
}

describe("kr.cupost", () => {
  test("treats 수령완료 as delivered and 점포도착 as waiting for pickup", async () => {
    const { trackInfo, fetcher } = await track(
      result({
        stepCode: "5",
        stepName: "수령완료",
        // The site draws the first entry as the latest one.
        detailList: [
          detail("2026-11-29", "10:05", "수령완료"),
          detail("2026-11-28", "15:20", "점포도착"),
          detail("2026-11-28", "03:10", "이동중"),
          detail("2026-11-27", "21:00", "택배수거"),
          detail("2026-11-27", "18:10", "접수완료"),
        ],
      })
    );

    const info = await trackInfo;
    expect(fetcher.requests).toHaveLength(1);
    const { url, init } = fetcher.requests[0];
    expect(url).toBe(
      "https://www.cupost.co.kr/postbox/delivery/allResultJson.cupost"
    );
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe("invoice_no=123456789012&kind_type=all");
    expect(new Headers(init?.headers).get("user-agent")).toContain(
      "Mozilla/5.0"
    );

    expect(info.events.map((event) => event.status.code)).toEqual([
      TrackEventStatusCode.InformationReceived,
      TrackEventStatusCode.AtPickup,
      TrackEventStatusCode.InTransit,
      TrackEventStatusCode.AvailableForPickup,
      TrackEventStatusCode.Delivered,
    ]);
    expect(info.events[4].time?.toISO()).toBe("2026-11-29T10:05:00.000+09:00");
    expect(info.sender).toBeNull();
    expect(info.recipient).toBeNull();
    const serialized = JSON.stringify(info.events);
    for (const personal of ["홍*동", "김*수", "시험점", "시험로", "02-000"]) {
      expect(serialized).not.toContain(personal);
    }
  });

  test("keeps an arrived parcel undelivered until it is picked up", async () => {
    const { trackInfo } = await track(
      result({
        stepCode: "4",
        stepName: "점포도착",
        detailList: [
          detail("2026-11-28", "15:20", "점포도착"),
          detail("2026-11-27", "18:10", "접수완료"),
        ],
      })
    );

    const info = await trackInfo;
    expect(info.events.map((event) => event.status.code)).toEqual([
      TrackEventStatusCode.InformationReceived,
      TrackEventStatusCode.AvailableForPickup,
    ]);
  });

  test("throws NotFoundError for the answer to a fake tracking number", async () => {
    const { trackInfo } = await track(
      result({
        kind: "NO_RESULT",
        kindCode: "noresult",
        kindName: "",
        stepCode: "",
        stepName: "",
        stepList: [
          { icon: "receipt", code: "1", name: "접수완료" },
          { icon: "in", code: "2", name: "배송중" },
          { icon: "start", code: "3", name: "배송출발" },
          { icon: "complete", code: "4", name: "배송완료" },
        ],
        detailList: "",
      })
    );

    await expect(trackInfo).rejects.toBeInstanceOf(NotFoundError);
  });

  test("throws NotFoundError when only kind tells there is no result", async () => {
    const { trackInfo } = await track(
      result({ kind: "NO_RESULT", kindCode: undefined, detailList: "" })
    );

    await expect(trackInfo).rejects.toBeInstanceOf(NotFoundError);
  });

  test("looks up 국내택배 with CJ Logistics by CU's invoice number", async () => {
    const { trackInfo, localCarrier } = await track(
      result({ kindCode: "local", invoiceNo: "987654321098", detailList: "" })
    );

    await trackInfo;
    expect(localCarrier.trackedNumbers).toEqual(["987654321098"]);
  });

  test("falls back to the given number when CU's invoice number is unusable", async () => {
    const { trackInfo, localCarrier } = await track(
      result({ kindCode: "local", invoiceNo: "9876****1098", detailList: "" })
    );

    await trackInfo;
    expect(localCarrier.trackedNumbers).toEqual(["123456789012"]);
  });

  test("adds a delivered event at the final step when the status name is unknown", async () => {
    const { trackInfo } = await track(
      result({
        stepCode: "5",
        stepName: "수령완료",
        detailList: [
          detail("2026-11-29", "10:05", "고객 수령 확인"),
          detail("2026-11-27", "18:10", "접수완료"),
        ],
      })
    );

    const info = await trackInfo;
    const last = info.events[info.events.length - 1];
    expect(last.status.code).toBe(TrackEventStatusCode.Delivered);
    expect(last.status.name).toBe("수령완료");
    expect(last.time).toBeNull();
  });

  test("does not add a delivered event after a return", async () => {
    const { trackInfo } = await track(
      result({
        stepCode: "5",
        stepName: "수령완료",
        detailList: [detail("2026-12-05", "10:05", "반품 수령완료")],
      })
    );

    const info = await trackInfo;
    expect(
      info.events.some(
        (event) => event.status.code === TrackEventStatusCode.Delivered
      )
    ).toBe(false);
  });

  test("reads no events when detailList is not an array", async () => {
    const { trackInfo } = await track(
      result({ stepCode: "1", detailList: "" })
    );

    const info = await trackInfo;
    expect(info.events).toEqual([]);
  });
});
