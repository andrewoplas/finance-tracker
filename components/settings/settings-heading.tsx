import { Icon, type IconName } from '@/components/ui/icon';
import type { ReactNode } from 'react';

const icons = {
  assistant: 'Sparkles', export: 'ArrowDownToLine', keys: 'Lock', sms: 'MessageSquare', appearance: 'Moon',
  categories: 'LayoutGrid', link: 'Globe', tags: 'Tag', profile: 'CircleUser', accounts: 'Wallet',
} satisfies Record<string, IconName>;

export function SettingsHeading({ icon, title, description, id, badge }: {
  icon: keyof typeof icons;
  title: string;
  description: ReactNode;
  id?: string;
  badge?: string;
}) {
  return <header className="settings-card-heading">
    <Icon className="settings-icon" name={icons[icon]} size={20} />
    <div><div className="settings-title-row"><h2 id={id}>{title}</h2>{badge && <span className="settings-badge">{badge}</span>}</div><p className="muted">{description}</p></div>
  </header>;
}
