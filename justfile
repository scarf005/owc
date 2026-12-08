default:
    @just --list

dev:
    pnpm dev

check:
    pnpm check

test:
    pnpm test

pre-commit:
    pnpm pre-commit

validate:
    pnpm validate

build:
    pnpm build

crawl:
    pnpm crawl:guide

# 수집·검증 후 DB·이미지·스냅샷을 커밋합니다. 변경 사항이 있으면 시작하지 않습니다.
update-db:
    node --permission --allow-fs-read=. --allow-fs-write=. --allow-child-process scripts/update-guide-data.ts

# 수집·검증 후 데이터가 바뀌었으면 guide-data release를 게시합니다.
publish:
    pnpm publish:guide
