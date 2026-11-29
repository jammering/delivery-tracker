import { z } from "zod";

// 실제 운송장으로 확인 필요: 이벤트 칸(actDate·actTime·chkPointDesc·stationName)은
// 사이트 개편 전 응답(resultAPI.body.resultList[].tracking) 기준이다.
const IlyangLogisTrackingEventSchema = z
  .object({
    actDate: z.string(),
    actTime: z.string(),
    chkPointDesc: z.string(),
    stationName: z.string().nullable().optional(),
  })
  .passthrough();
type IlyangLogisTrackingEvent = z.infer<typeof IlyangLogisTrackingEventSchema>;

// 개편 전 resultAPI.body.resultList 가 rows 로 이름만 바뀌었다.
// 없는 번호는 tracking 이 null 이고 resultDesc 에 사유가 온다(예: "잘못된 운송장 번호").
const IlyangLogisTrackingRowSchema = z
  .object({
    lastTrackingDesc: z.string().nullable().optional(),
    resultDesc: z.string().nullable().optional(),
    tracking: z.array(IlyangLogisTrackingEventSchema).nullable().optional(),
  })
  .passthrough();

// 개편 전 resultAPI.head 가 result 로 이름만 바뀌었다.
const IlyangLogisTrackingInfoResponseSchema = z
  .object({
    result: z
      .object({
        returnCode: z.string(),
        returnDesc: z.string().nullable().optional(),
      })
      .passthrough(),
    rows: z.array(IlyangLogisTrackingRowSchema).nullable().optional(),
  })
  .passthrough();

export { IlyangLogisTrackingInfoResponseSchema, type IlyangLogisTrackingEvent };
