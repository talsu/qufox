-- Reverse of theme_chosen. 직접 고른 DARK 와 기본값 DARK 의 구분만 잃는다. theme 값은 그대로다.
ALTER TABLE "UserSettings" DROP COLUMN IF EXISTS "themeChosen";
