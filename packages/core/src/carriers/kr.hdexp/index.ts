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
import { zodIssuesForLog } from "../../zodIssuesForLog";
import {
  HapdongExpressTrackingInfoResponseSchema,
  type HapdongExpressScan,
} from "./HapdongExpressAPISchemas";

const carrierLogger = rootLogger.child({
  carrierId: "kr.hdexp",
});

class HapdongExpress extends Carrier {
  readonly carrierId = "kr.hdexp";

  public async track(input: CarrierTrackInput): Promise<TrackInfo> {
    return await new HapdongExpressTrackScraper(
      this.upstreamFetcher,
      input.trackingNumber
    ).track();
  }
}

class HapdongExpressTrackScraper {
  private readonly logger: Logger;

  constructor(
    readonly upstreamFetcher: CarrierUpstreamFetcher,
    readonly trackingNumber: string
  ) {
    this.logger = carrierLogger.child({ trackingNumber });
  }

  public async track(): Promise<TrackInfo> {
    const queryString = new URLSearchParams({
      barcode: this.trackingNumber,
    }).toString();

    // The old endpoint (/deliverySearch2.hd) now only answers with a notice
    // pointing to this one.
    const response = await this.upstreamFetcher.fetch(
      `https://hdexp.co.kr/new/delivery_search_proc.do?${queryString}`,
      {
        headers: {
          accept: "application/json",
        },
      }
    );

    const traceResponseJson: unknown = await response.json();
    this.logger.debug("traceResponseJson", {
      traceResponseJson,
    });

    const safeParseResult =
      await HapdongExpressTrackingInfoResponseSchema.safeParseAsync(
        traceResponseJson
      );
    if (!safeParseResult.success) {
      this.logger.warn("traceResponseJson parse failed", {
        issues: zodIssuesForLog(safeParseResult.error),
      });
      throw new InternalError("Unexpected response");
    }

    const { result, data } = safeParseResult.data;
    // The carrier answers "fail" both for wrong tracking numbers and for
    // numbers older than four months.
    if (result !== "suc" || data === null || data === undefined) {
      throw new NotFoundError(
        "잘못된 운송장번호이거나 조회할 수 없는 운송장입니다."
      );
    }

    const events = (data.scanList ?? []).map((scan) => this.parseEvent(scan));
    return {
      events: this.sortEvents(events),
      sender: null,
      recipient: null,
      carrierSpecificData: new Map(),
    };
  }

  private parseEvent(scan: HapdongExpressScan): TrackEvent {
    const status = scan.scanTypeNm?.trim() ?? null;
    const locationName = scan.strtPointNm?.trim() ?? null;
    return {
      status: {
        code: this.parseStatusCode(status),
        name: status,
        carrierSpecificData: new Map(),
      },
      time: this.parseTime(scan.scanDt),
      location:
        locationName === null || locationName === ""
          ? null
          : {
              name: locationName,
              countryCode: "KR",
              postalCode: null,
              carrierSpecificData: new Map(),
            },
      contact: null,
      description: status,
      carrierSpecificData: new Map(),
    };
  }

  private parseStatusCode(status: string | null): TrackEventStatusCode {
    switch (status) {
      case "예약접수":
        return TrackEventStatusCode.InformationReceived;
      case "접수":
        return TrackEventStatusCode.AtPickup;
      case "노선상차":
      case "터미널":
      case "도착":
      case "발송":
      case "지연도착":
        return TrackEventStatusCode.InTransit;
      case "배송중":
        return TrackEventStatusCode.OutForDelivery;
      // The carrier's tracking page shows "인수확인" as 배달완료.
      case "인수확인":
      case "배송완료":
      case "배달완료":
        return TrackEventStatusCode.Delivered;
    }

    this.logger.warn("Unexpected status code", {
      status,
    });

    return TrackEventStatusCode.Unknown;
  }

  private parseTime(time: string | null | undefined): DateTime | null {
    if (time === null || time === undefined) {
      this.logger.warn("time null");
      return null;
    }

    // e.g. "2025-03-04 14:23:11", sometimes with fractional seconds
    const matched = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})(:\d{2})?/.exec(
      time.trim()
    );
    if (matched === null) {
      this.logger.warn("time parse error", {
        inputTime: time,
      });
      return null;
    }

    const result = DateTime.fromFormat(
      `${matched[1]} ${matched[2]}${matched[3] ?? ":00"}`,
      "yyyy-MM-dd HH:mm:ss",
      {
        zone: "Asia/Seoul",
      }
    );
    if (!result.isValid) {
      this.logger.warn("time parse error", {
        inputTime: time,
        invalidReason: result.invalidReason,
      });
      return null;
    }

    return result;
  }

  // TrackInfo.events must be ordered from oldest to newest.
  private sortEvents(events: TrackEvent[]): TrackEvent[] {
    if (events.some((event) => event.time === null)) {
      return events;
    }
    return [...events].sort(
      (a, b) => (a.time?.toMillis() ?? 0) - (b.time?.toMillis() ?? 0)
    );
  }
}

export { HapdongExpress };
