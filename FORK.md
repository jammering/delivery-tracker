# jammering 포크

아키파이 배송완료 감지용으로 [shlee322/delivery-tracker](https://github.com/shlee322/delivery-tracker)를 셀프 호스팅하려고 만든 포크입니다. 쓰는 곳은 [jammering/akify-be#1272](https://github.com/jammering/akify-be/issues/1272)입니다. 라이선스는 원본과 같은 Elastic License 2.0이고, 우리 서비스 안에서만 씁니다.

## 원본과 다른 점

- 서버(`packages/server`)가 택배사의 `NOT_FOUND`·`BAD_REQUEST`를 `INTERNAL`로 바꾸지 않고 그대로 돌려줍니다. 원본은 모두 `INTERNAL`(`Internal error`)로 바꿔서 틀린 운송장과 조회 고장을 가를 수 없습니다.
- 합동택배(`kr.hdexp`)를 추가했습니다. 예전 주소(`/deliverySearch2.hd`)는 새 주소를 알리는 문구만 돌려줘서 `/new/delivery_search_proc.do`를 씁니다. 배달완료는 택배사 조회 화면과 같이 `인수확인`입니다.
- CU 편의점택배(`kr.cupost`)는 원본 그대로 CJ대한통운으로 조회합니다(원본의 별칭). CU 반값택배는 CU 자체 망이라 아직 조회되지 않습니다.

## 이미지

`main`에 푸시하거나 PR을 올리면 GitHub Actions가 테스트 뒤 `ghcr.io/jammering/delivery-tracker:sha-<커밋 7자리>`로 올립니다. `main`은 `:main` 태그도 붙습니다. akify-be는 `sha-` 태그를 고정해서 씁니다.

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
