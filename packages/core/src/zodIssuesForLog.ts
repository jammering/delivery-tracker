import { type ZodError } from "zod";

// 택배사 응답에는 받는 분·보내는 분 이름, 전화번호, 주소가 들어 있다.
// 응답 검사가 실패해도 값은 빼고 어느 칸이 어떻게 틀렸는지만 남긴다.
function zodIssuesForLog(
  error: ZodError
): Array<{ path: string; code: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    code: issue.code,
  }));
}

export { zodIssuesForLog };
