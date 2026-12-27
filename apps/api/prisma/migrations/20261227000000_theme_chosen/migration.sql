-- 사용자가 테마를 직접 골랐는지 기록한다. 고른 적이 없으면 브라우저의 테마를 유지하기 위해서다.
--
-- ADDITIVE 컬럼 1개다. 기존 행의 theme 값은 바꾸지 않는다. 기존 LIGHT/SYSTEM 은 직접 골라야만
-- 저장되므로 앱이 고른 값으로 본다. 기존 DARK 는 기본값과 구분할 수 없어 false 로 남는다.
-- 이전 버전 앱은 이 컬럼을 읽거나 쓰지 않으므로 배포 전에 먼저 적용할 수 있다.

ALTER TABLE "UserSettings"
  ADD COLUMN IF NOT EXISTS "themeChosen" BOOLEAN NOT NULL DEFAULT false;
