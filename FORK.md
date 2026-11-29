# jammering 포크

아키파이 배송완료 감지용으로 [shlee322/delivery-tracker](https://github.com/shlee322/delivery-tracker)를 셀프 호스팅하려고 만든 포크입니다. 쓰는 곳은 [jammering/akify-be#1272](https://github.com/jammering/akify-be/issues/1272)입니다. 라이선스는 원본과 같은 Elastic License 2.0이고, 우리 서비스 안에서만 씁니다.

## 원본과 다른 점

- 서버(`packages/server`)가 택배사의 `NOT_FOUND`·`BAD_REQUEST`를 `INTERNAL`로 바꾸지 않고 그대로 돌려줍니다. 원본은 모두 `INTERNAL`(`Internal error`)로 바꿔서 틀린 운송장과 조회 고장을 가를 수 없습니다.
- 합동택배(`kr.hdexp`)를 추가했습니다. 예전 주소(`/deliverySearch2.hd`)는 새 주소를 알리는 문구만 돌려줘서 `/new/delivery_search_proc.do`를 씁니다. 배달완료는 택배사 조회 화면과 같이 `인수확인`입니다.
- CU 편의점택배(`kr.cupost`)는 CU 사이트가 쓰는 `allResultJson.cupost`(`kind_type=all`)로 조회합니다. 원본은 CJ대한통운 조회의 별칭이라 반값택배(CU 자체 망)를 못 찾았습니다.
  - 반값택배는 `수령완료`(구매자가 찾아감)가 배달완료이고, `점포도착`은 찾아가기 전 상태(`AVAILABLE_FOR_PICKUP`)입니다. GS 반값택배(`kr.cvsnet`)와 같습니다.
  - CU가 국내택배(`local`)라고 답하면 지금까지처럼 CJ대한통운으로 조회합니다.
  - 단계 이름과 날짜 모양은 실제 운송장으로 확인해야 합니다. 지금 단계가 마지막 단계(아이콘 `complete`)인데 기록의 단계 이름을 못 알아보면 시각 없이 배달완료로 둡니다.
- 일양로지스(`kr.ilyanglogis`): 사이트 개편으로 바뀐 주소(`/tracking/trackingByDeliNo.do`)와 응답 모양(`result`·`rows`)을 씁니다. 이벤트 칸은 개편 전 기준이라 실제 운송장으로 확인해야 합니다.
- 우리택배(`kr.honamlogis`): 예전 도메인(`inkoin.com`)을 다른 사이트가 써서 우리택배 사이트(`http://www.woorilogis.co.kr`)로 바꿨습니다. https는 연결되지 않습니다. 이벤트 칸은 실제 운송장으로 확인해야 합니다.
- 일양·우리·CU는 브라우저 User-Agent를 붙여 요청합니다. 일양은 없으면 403입니다.
- 응답에는 받는 분·보내는 분 이름, 전화번호, 주소가 들어 있어서 원본 응답은 debug 로그로만 남깁니다. 서버는 debug보다 높은 로그에서 원본 응답 칸(`…Json`·`…Body`·`html` 등)을 `[omitted]`로 바꿉니다. 원본 택배사 코드 일부가 응답 검사에 실패하면 원본 응답을 warn·error로 남기기 때문입니다.
- 건영택배(`kr.kunyoung`)는 고치지 않았습니다. 2026-11-29 기준 사이트 전체가 "데이터 베이스 연결 오류"를 내고 https는 연결되지 않습니다(택배사 쪽 장애).

## 이미지

`main`에 푸시하거나 PR을 올리면 GitHub Actions가 테스트 뒤 `ghcr.io/jammering/delivery-tracker:sha-<커밋 7자리>`로 올립니다. `main`은 `:main` 태그도 붙습니다. akify-be는 `sha-` 태그를 고정해서 씁니다.

이미지는 공개로 둡니다(운영 서버가 로그인 없이 받습니다). `.dockerignore`로 `.git`을 빼고 checkout이 토큰을 남기지 않게 해서, 저장소 기록과 빌드 토큰이 이미지에 들어가지 않습니다.

서버는 `4000` 포트에서 GraphQL을 받습니다.

```sh
docker run --rm -p 4000:4000 ghcr.io/jammering/delivery-tracker:main
```

## 원본 따라가기

```sh
git remote add upstream https://github.com/shlee322/delivery-tracker.git
git fetch upstream
git switch -c chore/sync-upstream origin/main
git merge upstream/main
```

PR로 `main`에 합친 뒤 새 `sha-` 태그를 akify-be에 올립니다.
