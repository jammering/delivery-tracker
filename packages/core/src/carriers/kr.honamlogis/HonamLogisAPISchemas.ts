import { z } from "zod";

// 실제 운송장으로 확인 필요: 이벤트 칸(SCAN_DM·SCANGB_NM·SCAN_USER_NM)은
// 예전 도메인(inkoin.com) 응답 기준이다. 새 도메인도 없는 번호에 같은 모양
// ({"MSG_ID":"0000","ODS0_TOTAL":0,"ODS0":[]})으로 답한다.
const HonamLogisTrackingInfoTrackTrackingDetailSchema = z
  .object({
    /* Date */
    SCAN_DM: z.string(),
    /* status */
    SCANGB_NM: z.string(),
    /* location name */
    SCAN_USER_NM: z.string().nullable().optional(),
  })
  .passthrough();
type HonamLogisTrackingInfoTrackTrackingDetail = z.infer<
  typeof HonamLogisTrackingInfoTrackTrackingDetailSchema
>;

const HonamLogisTrackingInfoTrackSchema = z
  .object({
    TRACKING_DTL: z.array(HonamLogisTrackingInfoTrackTrackingDetailSchema),
  })
  .passthrough();

const HonamLogisTrackingInfoResponseSchema = z
  .object({
    MSG_ID: z.string(),
    ODS0_TOTAL: z.number(),
    ODS0: z.array(HonamLogisTrackingInfoTrackSchema),
  })
  .passthrough();

type HonamLogisTrackingInfoResponse = z.infer<
  typeof HonamLogisTrackingInfoResponseSchema
>;

export {
  HonamLogisTrackingInfoTrackTrackingDetailSchema,
  type HonamLogisTrackingInfoTrackTrackingDetail,
  HonamLogisTrackingInfoResponseSchema,
  type HonamLogisTrackingInfoResponse,
};
