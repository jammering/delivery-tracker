import { type Logger } from "winston";
import {
  Carrier,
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
import {
  HonamLogisTrackingInfoResponseSchema,
  type HonamLogisTrackingInfoResponse,
  type HonamLogisTrackingInfoTrackTrackingDetail,
} from "./HonamLogisAPISchemas";

const carrierLogger = rootLogger.child({
  carrierId: "kr.honamlogis",
});

class HonamLogis extends Carrier {
  readonly carrierId = "kr.honamlogis";

  public async track(input: CarrierTrackInput): Promise<TrackInfo> {
    return await new HonamLogisTrackScraper(
      this.upstreamFetcher,
      input.trackingNumber
    ).track();
  }
}

class HonamLogisTrackScraper {
  private readonly logger: Logger;

  constructor(
    readonly upstreamFetcher: CarrierUpstreamFetcher,
    readonly trackingNumber: string
  ) {
    this.logger = carrierLogger.child({ trackingNumber });
  }

  public async track(): Promise<TrackInfo> {
    // 예전 도메인(inkoin.com)은 다른 사이트가 쓰고 있다. 같은 시스템이 우리택배
    // 사이트로 옮겨 갔고, https 로는 연결되지 않는다.
    const response = await this.upstreamFetcher.fetch(
      "http://www.woorilogis.co.kr/tracking_number.php",
      {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
          "user-agent": BROWSER_USER_AGENT,
        },
        body: new URLSearchParams({
          SLIP_BARCD: this.trackingNumber,
        }).toString(),
      }
    );
    if (!response.ok) {
      throw new InternalError(`[우리택배] HTTP ${response.status}`);
    }

    const traceResponseJson: unknown = await response.json();
    this.logger.debug("traceResponseJson", {
      traceResponseJson,
    });

    const safeParseResult =
      await HonamLogisTrackingInfoResponseSchema.safeParseAsync(
        traceResponseJson
      );
    if (!safeParseResult.success) {
      this.logger.warn("traceResponseJson parse failed", {
        issues: zodIssuesForLog(safeParseResult.error),
      });
      throw new InternalError("Unexpected response");
    }

    const trackingInfo: HonamLogisTrackingInfoResponse = safeParseResult.data;
    if (trackingInfo.ODS0_TOTAL < 1) {
      throw new NotFoundError();
    }

    const ods = trackingInfo.ODS0.at(0);
    if (ods === undefined) {
      throw new InternalError();
    }

    const events: TrackEvent[] = [];
    for (const event of ods.TRACKING_DTL) {
      events.push(this.parseEvent(event));
    }
    return {
      events,
      sender: {
        name: null,
        location: null,
        phoneNumber: null,
        carrierSpecificData: new Map(),
      },
      recipient: {
        name: null,
        location: null,
        phoneNumber: null,
        carrierSpecificData: new Map(),
      },
      carrierSpecificData: new Map(),
    };
  }

  private parseEvent(
    event: HonamLogisTrackingInfoTrackTrackingDetail
  ): TrackEvent {
    return {
      status: {
        code: this.parseStatusCode(event.SCANGB_NM),
        name: event.SCANGB_NM,
        carrierSpecificData: new Map(),
      },
      time: this.parseTime(event.SCAN_DM),
      location: {
        name: event.SCAN_USER_NM ?? null,
        countryCode: "KR",
        postalCode: null,
        carrierSpecificData: new Map(),
      },
      contact: null,
      description: this.parseDescription(event.SCANGB_NM),
      carrierSpecificData: new Map(),
    };
  }

  // 실제 운송장으로 확인 필요: 단계 이름은 예전 도메인 응답 기준이다.
  private parseStatusCode(status: string | null): TrackEventStatusCode {
    switch (status) {
      case "노선상차":
        return TrackEventStatusCode.InTransit;
      case "집하입고":
        return TrackEventStatusCode.InTransit;
      case "집하상차":
        return TrackEventStatusCode.InTransit;
      case "HUB T/M도착":
        return TrackEventStatusCode.InTransit;
      case "T/M출고":
        return TrackEventStatusCode.InTransit;
      case "터미널출고":
        return TrackEventStatusCode.InTransit;
      case "터미널입고":
        return TrackEventStatusCode.InTransit;
      case "노선하차":
        return TrackEventStatusCode.InTransit;
      case "영업소입고":
        return TrackEventStatusCode.InTransit;
      case "배송출발":
        return TrackEventStatusCode.OutForDelivery;
      case "배송완료":
        return TrackEventStatusCode.Delivered;
    }

    this.logger.warn("Unexpected status code", {
      status,
    });

    return TrackEventStatusCode.Unknown;
  }

  private parseDescription(status: string | null): string | null {
    return status;
  }

  private parseTime(time: string | null): DateTime | null {
    if (time === null) {
      return null;
    }

    const result = DateTime.fromFormat(time, "yyyyMMddHHmmss", {
      zone: "Asia/Seoul",
    });

    if (!result.isValid) {
      this.logger.warn("time parse error", {
        inputTime: time,
        invalidReason: result.invalidReason,
      });
      return result;
    }

    return result;
  }
}

export { HonamLogis };
