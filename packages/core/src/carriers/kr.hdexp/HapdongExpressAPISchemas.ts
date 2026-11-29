import { z } from "zod";

const HapdongExpressScanSchema = z
  .object({
    /* Date, e.g. "2025-03-04 14:23:11" */
    scanDt: z.string().nullable(),
    /* status, e.g. "인수확인" */
    scanTypeNm: z.string().nullable(),
    /* location name */
    strtPointNm: z.string().nullable().optional(),
  })
  .passthrough();
type HapdongExpressScan = z.infer<typeof HapdongExpressScanSchema>;

const HapdongExpressTrackingInfoSchema = z
  .object({
    scanList: z.array(HapdongExpressScanSchema).nullable(),
  })
  .passthrough();

const HapdongExpressTrackingInfoResponseSchema = z
  .object({
    /* "suc" when found, "fail" otherwise */
    result: z.string(),
    data: HapdongExpressTrackingInfoSchema.nullable().optional(),
  })
  .passthrough();
type HapdongExpressTrackingInfoResponse = z.infer<
  typeof HapdongExpressTrackingInfoResponseSchema
>;

export {
  HapdongExpressScanSchema,
  type HapdongExpressScan,
  HapdongExpressTrackingInfoResponseSchema,
  type HapdongExpressTrackingInfoResponse,
};
