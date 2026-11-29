import { z } from "zod";

// CU 사이트(main.cupost 의 setDeliverResultNew)가 그리는 allResultJson 응답이다.
// result 에는 받는 분·보내는 분 이름(receiverName·senderName)과 점포 이름·주소
// (storeName·receiverStoreName·receiverStoreAddr 등)도 오지만 읽지 않는다.

const CodeSchema = z.union([z.string(), z.number()]).nullable().optional();

// 실제 운송장으로 확인 필요: 기록 칸의 값 모양(strDate·strTime·statName).
// procName·procTel·addMsg 에는 점포 이름·전화번호·안내 문구가 와서 읽지 않는다.
const CUPostDetailSchema = z
  .object({
    strDate: z.string().nullable().optional(),
    strTime: z.string().nullable().optional(),
    statName: z.string().nullable().optional(),
  })
  .passthrough();
type CUPostDetail = z.infer<typeof CUPostDetailSchema>;

const CUPostStepSchema = z
  .object({
    code: CodeSchema,
    name: z.string().nullable().optional(),
    icon: z.string().nullable().optional(),
  })
  .passthrough();

const CUPostResultSchema = z
  .object({
    // 없는 번호에는 kind "NO_RESULT", kindCode "noresult" 가 온다. 둘 중 하나만 올 때도 있다.
    kind: z.string().nullable().optional(),
    // local(국내택배) / store(반값택배) / fast(내일보장) / premium / pickup / int / noresult
    kindCode: z.string().nullable().optional(),
    invoiceNo: z.string().nullable().optional(),
    stepCode: CodeSchema,
    stepName: z.string().nullable().optional(),
    stepList: z.array(CUPostStepSchema).nullable().optional(),
    // 기록이 없으면 배열이 아니라 빈 문자열("")이 온다.
    detailList: z
      .union([z.array(CUPostDetailSchema), z.string()])
      .nullable()
      .optional(),
  })
  .passthrough();
type CUPostResult = z.infer<typeof CUPostResultSchema>;

const CUPostTrackingInfoResponseSchema = z
  .object({
    result: CUPostResultSchema.nullable().optional(),
  })
  .passthrough();

export {
  CUPostTrackingInfoResponseSchema,
  type CUPostResult,
  type CUPostDetail,
};
