import * as winston from "winston";
import { logger as coreLogger } from "@delivery-tracker/core";
import { DateTime } from "luxon";

// 택배사 응답에는 받는 분·보내는 분 이름, 전화번호, 주소가 들어 있다. 원본 택배사
// 코드 일부(CJ대한통운·GS·경동 등)는 응답 검사가 실패하면 원본 응답을 warn·error 로도
// 남겨서, debug 보다 높은 로그에서는 원본 응답 칸을 뺀다.
const RAW_RESPONSE_FIELD_PATTERN =
  /(Json|Body|Html|^html|^data|^trackingInfo)$/;

const dropRawResponses = winston.format((info) => {
  if (info.level === "debug" || info.level === "silly") {
    return info;
  }
  for (const key of Object.keys(info)) {
    if (RAW_RESPONSE_FIELD_PATTERN.test(key)) {
      info[key] = "[omitted]";
    }
  }
  return info;
});

function initLogger(): void {
  coreLogger.rootLogger.format = winston.format.combine(
    dropRawResponses(),
    winston.format.json({
      replacer: (key, value) => {
        // luxon
        if (value instanceof DateTime) {
          return value.toISO();
        }

        // libphonenumber-js / PhoneNumber
        if (
          typeof value === "object" &&
          value !== null &&
          "number" in value &&
          typeof value.number === "string"
        ) {
          return value.number;
        }
        return value;
      },
    })
  );

  if (process.env.LOG_LEVEL) {
    coreLogger.rootLogger.level = process.env.LOG_LEVEL;
  }

  // TODO : file mode
  coreLogger.rootLogger.add(new winston.transports.Console());
}

export { initLogger };
