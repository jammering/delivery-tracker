import { type Logger } from "winston";
import {
  Carrier,
  type CarrierInitInput,
  type CarrierTrackInput,
  type TrackInfo,
  type TrackEvent,
  TrackEventStatusCode,
} from "../../core";
import { rootLogger } from "../../logger";
import { InternalError, NotFoundError } from "../../core/errors";
import { DateTime } from "luxon";
import { type CarrierUpstreamFetcher } from "../../carrier-upstream-fetcher/CarrierUpstreamFetcher";
import { BROWSER_USER_AGENT } from "../../carrier-upstream-fetcher/BrowserUserAgent";
import { zodIssuesForLog } from "../../zodIssuesForLog";
import { CJLogistics } from "../kr.cjlogistics";
import {
  CUPostTrackingInfoResponseSchema,
  type CUPostResult,
  type CUPostDetail,
} from "./CUPostAPISchemas";

const carrierLogger = rootLogger.child({
  carrierId: "kr.cupost",
});

const KIND_CODES_WITH_DETAILS = new Set([
  "store",
  "fast",
  "premium",
  "pickup",
  "int",
]);

// 원본은 kr.cupost 를 CJ대한통운 조회의 별칭으로 두어 반값택배(CU 자체 망)를 못 찾았다.
// CU 사이트가 종류를 가리지 않고 한 번에 조회하는 API 를 쓴다.
class CUPost extends Carrier {
  readonly carrierId = "kr.cupost";

  // CU 국내택배를 조회할 택배사(CJ대한통운)
  constructor(private readonly localCarrier: Carrier = new CJLogistics()) {
    super();
  }

  public async init(input: CarrierInitInput & any): Promise<void> {
    await super.init(input);
    await this.localCarrier.init(input);
  }

  public async track(input: CarrierTrackInput): Promise<TrackInfo> {
    return await new CUPostTrackScraper(
      this.upstreamFetcher,
      input.trackingNumber,
      this.localCarrier
    ).track();
  }
}

class CUPostTrackScraper {
  private readonly logger: Logger;

  constructor(
    readonly upstreamFetcher: CarrierUpstreamFetcher,
    readonly trackingNumber: string,
    readonly localCarrier: Carrier
  ) {
    this.logger = carrierLogger.child({ trackingNumber });
  }

  public async track(): Promise<TrackInfo> {
    const response = await this.upstreamFetcher.fetch(
      "https://www.cupost.co.kr/postbox/delivery/allResultJson.cupost",
      {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
          "user-agent": BROWSER_USER_AGENT,
          "x-requested-with": "XMLHttpRequest",
        },
        // kind_type 을 local·store 로 보내면 없는 번호에 {} 가 온다.
        // all 은 종류를 가리지 않고 찾는다.
        body: new URLSearchParams({
          invoice_no: this.trackingNumber,
          kind_type: "all",
        }).toString(),
      }
    );
    if (!response.ok) {
      throw new InternalError(`[CU] HTTP ${response.status}`);
    }

    const traceResponseJson: unknown = await response.json();
    this.logger.debug("traceResponseJson", {
      traceResponseJson,
    });

    const safeParseResult =
      await CUPostTrackingInfoResponseSchema.safeParseAsync(traceResponseJson);
    if (!safeParseResult.success) {
      this.logger.warn("traceResponseJson parse failed", {
        issues: zodIssuesForLog(safeParseResult.error),
      });
      throw new InternalError("Unexpected response");
    }

    const result = safeParseResult.data.result;
    const kindCode = (result?.kindCode ?? result?.kind ?? "")
      .trim()
      .toLowerCase();
    if (
      result === null ||
      result === undefined ||
      kindCode === "" ||
      kindCode === "noresult" ||
      kindCode === "no_result"
    ) {
      throw new NotFoundError("배송조회 결과가 없습니다.");
    }

    if (kindCode === "local") {
      return await this.trackLocal(result);
    }

    if (!KIND_CODES_WITH_DETAILS.has(kindCode)) {
      this.logger.warn("Unexpected kindCode", {
        kindCode,
      });
    }

    const events = this.parseEvents(result.detailList);
    if (this.isAtFinalStep(result) && !this.hasDeliveredOrException(events)) {
      // 실제 운송장으로 확인 필요: 단계는 마지막(배송완료)인데 기록의 단계 이름을
      // 못 알아본 경우다. 시각을 모르니 시각 없이 배송완료 기록을 붙인다.
      this.logger.warn("final step without delivered event", {
        stepName: result.stepName,
        statNames: events.map((event) => event.status.name),
      });
      events.push(this.finalStepEvent(result));
    }

    return {
      events,
      sender: null,
      recipient: null,
      carrierSpecificData: new Map(),
    };
  }

  // CU 국내택배는 CJ대한통운이 배송한다. CU 응답에도 기록이 오지만 실제 운송장으로
  // 확인하지 못해 지금까지처럼 CJ대한통운으로 조회한다. CU 가 국내택배라고 답한
  // 운송장만 넘기므로 다른 택배사의 같은 번호를 잘못 읽을 일은 없다.
  private async trackLocal(result: CUPostResult): Promise<TrackInfo> {
    // 실제 운송장으로 확인 필요: CU 응답의 invoiceNo 가 CJ대한통운 운송장 번호인지.
    const invoiceNo = result.invoiceNo?.trim() ?? "";
    return await this.localCarrier.track({
      trackingNumber: /^\d{10}(\d{2})?$/.test(invoiceNo)
        ? invoiceNo
        : this.trackingNumber,
    });
  }

  private parseEvents(detailList: CUPostResult["detailList"]): TrackEvent[] {
    if (!Array.isArray(detailList)) {
      return [];
    }

    // 화면은 첫 줄을 최근 기록으로 그린다. TrackInfo.events 는 오래된 것부터라
    // 뒤집은 뒤 시각으로 정렬한다.
    const events = detailList
      .map((detail) => this.parseEvent(detail))
      .reverse();
    if (events.some((event) => event.time === null)) {
      return events;
    }
    return events.sort(
      (a, b) => (a.time?.toMillis() ?? 0) - (b.time?.toMillis() ?? 0)
    );
  }

  private parseEvent(detail: CUPostDetail): TrackEvent {
    const status = detail.statName?.trim() ?? "";
    return {
      status: {
        code: this.parseStatusCode(status),
        name: status === "" ? null : status,
        carrierSpecificData: new Map(),
      },
      time: this.parseTime(detail.strDate, detail.strTime),
      location: null,
      contact: null,
      description: status === "" ? null : status,
      carrierSpecificData: new Map(),
    };
  }

  // 실제 운송장으로 확인 필요: 단계 이름은 CU 사이트 예전 화면 코드(setDeliverResult)에
  // 박혀 있던 값이다. 반값택배는 접수완료 → 택배수거 → 이동중 → 점포도착 → 수령완료,
  // 국내택배·내일보장은 접수완료 → 배송중 → 배송출발 → 배송완료다.
  // 받는 점포 도착은 구매자가 찾아가기 전이라 배송완료로 보지 않는다(GS 반값택배와 같다).
  private parseStatusCode(status: string): TrackEventStatusCode {
    const normalized = status.replace(/\s/g, "");
    if (/취소|반품|반송|회송/.test(normalized)) {
      return TrackEventStatusCode.Exception;
    }
    switch (normalized) {
      case "수령완료":
      case "배송완료":
      case "배달완료":
      case "고객전달":
        return TrackEventStatusCode.Delivered;
    }
    if (normalized.includes("점포도착")) {
      return TrackEventStatusCode.AvailableForPickup;
    }
    if (normalized.includes("출발")) {
      return TrackEventStatusCode.OutForDelivery;
    }
    if (/수거|집화|집하/.test(normalized)) {
      return TrackEventStatusCode.AtPickup;
    }
    if (
      /이동|배송중|상차|하차|입고|출고|도착|터미널|허브|센터/.test(normalized)
    ) {
      return TrackEventStatusCode.InTransit;
    }
    if (normalized.includes("접수")) {
      return TrackEventStatusCode.InformationReceived;
    }

    this.logger.warn("Unexpected status code", {
      status,
    });

    return TrackEventStatusCode.Unknown;
  }

  // 실제 운송장으로 확인 필요: 날짜·시각 모양. 예전 화면은 "yyyyMMddHHmm(ss)"를
  // 바꿔 그렸고 새 화면은 받은 그대로 그려서, 숫자만 모아 읽는다.
  private parseTime(
    date: string | null | undefined,
    time: string | null | undefined
  ): DateTime | null {
    const digits = `${date ?? ""}${time ?? ""}`.replace(/\D/g, "");
    const format =
      digits.length === 14
        ? "yyyyMMddHHmmss"
        : digits.length === 12
        ? "yyyyMMddHHmm"
        : null;
    const result =
      format === null
        ? null
        : DateTime.fromFormat(digits, format, { zone: "Asia/Seoul" });

    if (result === null || !result.isValid) {
      this.logger.warn("time parse error", {
        inputDate: date,
        inputTime: time,
        invalidReason: result?.invalidReason ?? null,
      });
      return null;
    }

    return result;
  }

  // 마지막 단계의 아이콘은 complete 다(반값택배는 수령완료, 국내택배는 배송완료).
  private isAtFinalStep(result: CUPostResult): boolean {
    const finalStep = result.stepList?.at(-1);
    const stepCode = String(result.stepCode ?? "");
    return (
      finalStep !== undefined &&
      finalStep.icon === "complete" &&
      stepCode !== "" &&
      String(finalStep.code ?? "") === stepCode
    );
  }

  private hasDeliveredOrException(events: TrackEvent[]): boolean {
    return events.some(
      (event) =>
        event.status.code === TrackEventStatusCode.Delivered ||
        event.status.code === TrackEventStatusCode.Exception
    );
  }

  private finalStepEvent(result: CUPostResult): TrackEvent {
    const stepName = result.stepName?.trim() ?? "";
    return {
      status: {
        code: TrackEventStatusCode.Delivered,
        name: stepName === "" ? null : stepName,
        carrierSpecificData: new Map(),
      },
      time: null,
      location: null,
      contact: null,
      description: stepName === "" ? null : stepName,
      carrierSpecificData: new Map(),
    };
  }
}

export { CUPost };
