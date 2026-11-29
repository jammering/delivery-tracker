import { type Logger } from "winston";
import {
  Carrier,
  type CarrierTrackInput,
  type TrackInfo,
  type TrackEvent,
  TrackEventStatusCode,
} from "../../core";
import { rootLogger } from "../../logger";
import {
  BadRequestError,
  InternalError,
  NotFoundError,
} from "../../core/errors";
import { DateTime } from "luxon";
import { type CarrierUpstreamFetcher } from "../../carrier-upstream-fetcher/CarrierUpstreamFetcher";
import { BROWSER_USER_AGENT } from "../../carrier-upstream-fetcher/BrowserUserAgent";
import { zodIssuesForLog } from "../../zodIssuesForLog";
import {
  IlyangLogisTrackingInfoResponseSchema,
  type IlyangLogisTrackingEvent,
} from "./IlyangLogisAPISchemas";

const carrierLogger = rootLogger.child({
  carrierId: "kr.ilyanglogis",
});

class IlyangLogis extends Carrier {
  readonly carrierId = "kr.ilyanglogis";

  public async track(input: CarrierTrackInput): Promise<TrackInfo> {
    return await new IlyangLogisTrackScraper(
      this.upstreamFetcher,
      input.trackingNumber
    ).track();
  }
}

class IlyangLogisTrackScraper {
  private readonly logger: Logger;

  constructor(
    readonly upstreamFetcher: CarrierUpstreamFetcher,
    readonly trackingNumber: string
  ) {
    this.logger = carrierLogger.child({ trackingNumber });
  }

  public async track(): Promise<TrackInfo> {
    // 사이트 개편으로 예전 주소(/include/getAPIResult.asp)는 404 다.
    const response = await this.upstreamFetcher.fetch(
      "https://www.ilyanglogis.co.kr/tracking/trackingByDeliNo.do",
      {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
          "user-agent": BROWSER_USER_AGENT,
        },
        // 같은 값을 JSON 으로 보내면 "해당 정보가 없습니다"만 온다.
        body: new URLSearchParams({
          trackingType: "0",
          blNum: this.trackingNumber,
        }).toString(),
      }
    );
    if (!response.ok) {
      throw new InternalError(`[일양로지스] HTTP ${response.status}`);
    }

    const traceResponseJson: unknown = await response.json();
    this.logger.debug("traceResponseJson", {
      traceResponseJson,
    });

    const safeParseResult =
      await IlyangLogisTrackingInfoResponseSchema.safeParseAsync(
        traceResponseJson
      );
    if (!safeParseResult.success) {
      this.logger.warn("traceResponseJson parse failed", {
        issues: zodIssuesForLog(safeParseResult.error),
      });
      throw new InternalError("Unexpected response");
    }

    const { result, rows } = safeParseResult.data;
    if (result.returnCode !== "R0") {
      throw new InternalError(
        `[일양로지스 내부 에러] code: ${result.returnCode}, msg: ${
          result.returnDesc ?? ""
        }`
      );
    }

    const row = rows?.at(0);
    if (row === null || row === undefined) {
      throw new InternalError();
    }

    if (row.tracking === null || row.tracking === undefined) {
      const message =
        typeof row.lastTrackingDesc === "string" && row.lastTrackingDesc !== ""
          ? row.lastTrackingDesc
          : row.resultDesc ?? "";

      if (message.startsWith("미 접수된 물품")) {
        throw new NotFoundError(message);
      }

      throw new BadRequestError(message === "" ? undefined : message);
    }

    const events = row.tracking.map((event) => this.parseEvent(event));
    return {
      events: this.sortEvents(events),
      sender: null,
      recipient: null,
      carrierSpecificData: new Map(),
    };
  }

  private parseEvent(event: IlyangLogisTrackingEvent): TrackEvent {
    const status = event.chkPointDesc.trim();
    const stationName = event.stationName?.trim() ?? "";
    return {
      status: {
        code: this.parseStatusCode(status),
        name: status,
        carrierSpecificData: new Map(),
      },
      time: this.parseTime(event.actDate, event.actTime),
      location:
        stationName === ""
          ? null
          : {
              name: stationName,
              countryCode: "KR",
              postalCode: null,
              carrierSpecificData: new Map(),
            },
      contact: null,
      description: stationName === "" ? status : `${status} - ${stationName}`,
      carrierSpecificData: new Map(),
    };
  }

  // 실제 운송장으로 확인 필요: 단계 이름은 사이트 개편 전 값이다.
  private parseStatusCode(status: string): TrackEventStatusCode {
    switch (status.replace(/\s/g, "")) {
      case "발송사무소인수":
        return TrackEventStatusCode.AtPickup;
      case "배송경유지출고":
      case "배송경유지도착":
        return TrackEventStatusCode.InTransit;
      case "직원배송중":
        return TrackEventStatusCode.OutForDelivery;
      case "배달완료":
      case "배송완료":
        return TrackEventStatusCode.Delivered;
    }

    this.logger.warn("Unexpected status code", {
      status,
    });

    return TrackEventStatusCode.Unknown;
  }

  // 실제 운송장으로 확인 필요: 개편 전에는 actDate "yyyyMMdd", actTime "HHmm" 이었다.
  // 구분 기호가 붙어 와도 읽도록 숫자만 모아 읽는다.
  private parseTime(date: string, time: string): DateTime | null {
    const digits = `${date}${time}`.replace(/\D/g, "");
    const result = DateTime.fromFormat(
      digits,
      digits.length === 14 ? "yyyyMMddHHmmss" : "yyyyMMddHHmm",
      {
        zone: "Asia/Seoul",
      }
    );

    if (!result.isValid) {
      this.logger.warn("time parse error", {
        inputDate: date,
        inputTime: time,
        invalidReason: result.invalidReason,
      });
      return null;
    }

    return result;
  }

  // TrackInfo.events 는 오래된 것부터 새 것 순서여야 한다.
  private sortEvents(events: TrackEvent[]): TrackEvent[] {
    if (events.some((event) => event.time === null)) {
      return events;
    }
    return [...events].sort(
      (a, b) => (a.time?.toMillis() ?? 0) - (b.time?.toMillis() ?? 0)
    );
  }
}

export { IlyangLogis };
