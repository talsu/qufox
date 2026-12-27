import {
  DropdownContent,
  DropdownRadioGroup,
  DropdownRadioItem,
  DropdownRoot,
  DropdownTrigger,
  Icon,
  Tooltip,
} from '../primitives';
import { THEME_CHOICES } from './themeChoices';
import { useTheme, type ThemePreference } from './ThemeProvider';

/**
 * DS ThemeMenu(v0.64.0). 아이콘 하나로 지금 테마를 보여 주고 다크, 라이트, 기기 테마를 연다.
 * 아이콘 모양은 DS CSS 가 html 의 data-theme, data-theme-choice 로 정한다.
 * 키보드와 초점은 앱 공용 메뉴(Radix)가 맡으므로 DS 목록에서는 모양만 가져온다.
 */
export function ThemeMenu(): JSX.Element {
  const { preference, setPreference } = useTheme();
  const current = THEME_CHOICES.find((c) => c.value === preference)!;
  const label = `테마: ${current.label}`;
  return (
    <DropdownRoot>
      <Tooltip label={label} side="top">
        <DropdownTrigger asChild>
          <button
            type="button"
            data-testid="theme-menu"
            aria-label={label}
            className="qf-btn qf-btn--ghost qf-btn--icon qf-btn--sm qf-theme-menu__button"
          >
            <svg className="qf-theme-menu__icon" viewBox="0 0 24 24" aria-hidden="true">
              <mask id="qf-theme-cut">
                <rect width="24" height="24" fill="white" />
                <circle className="qf-theme-menu__cut" cx="15" cy="9" r="6.2" fill="black" />
              </mask>
              <circle
                className="qf-theme-menu__disc"
                cx="12.35"
                cy="11.65"
                r="8.9"
                mask="url(#qf-theme-cut)"
              />
              <path
                className="qf-theme-menu__rays"
                d="M12 2.4v1.8M12 19.8v1.8M2.4 12h1.8M19.8 12h1.8M5.2 5.2l1.3 1.3M17.5 17.5l1.3 1.3M5.2 18.8l1.3-1.3M17.5 6.5l1.3-1.3"
              />
              <g className="qf-theme-menu__half">
                <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.9" />
                <path d="M12 4a8 8 0 0 1 0 16z" />
              </g>
            </svg>
          </button>
        </DropdownTrigger>
      </Tooltip>
      {/* 위치는 Radix 가 정한다. DS 목록의 absolute 를 되돌린다. */}
      <DropdownContent side="top" align="start" className="qf-theme-menu__list static">
        <DropdownRadioGroup
          value={preference}
          onValueChange={(next) => setPreference(next as ThemePreference)}
        >
          {THEME_CHOICES.map((c) => (
            <DropdownRadioItem key={c.value} value={c.value}>
              <Icon name={c.icon} />
              <span data-testid={`theme-menu-${c.value}`}>{c.label}</span>
            </DropdownRadioItem>
          ))}
        </DropdownRadioGroup>
      </DropdownContent>
    </DropdownRoot>
  );
}
