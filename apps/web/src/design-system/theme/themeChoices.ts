import type { IconName } from '../primitives/Icon';
import type { ThemePreference } from './ThemeProvider';

/** 테마 선택지. 하단 메뉴와 설정이 같은 이름과 아이콘을 쓴다. */
export const THEME_CHOICES: ReadonlyArray<{
  value: ThemePreference;
  label: string;
  hint: string;
  icon: IconName;
}> = [
  { value: 'dark', label: '다크', hint: '어두운 배경(기본).', icon: 'moon' },
  { value: 'light', label: '라이트', hint: '밝은 배경.', icon: 'sun' },
  { value: 'system', label: '기기 테마', hint: '기기 설정을 따릅니다.', icon: 'contrast' },
];
