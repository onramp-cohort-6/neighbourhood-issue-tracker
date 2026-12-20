import { Icon, type IconName } from "./icon";

type Props = { icon: IconName; title: string; text: string; children?: React.ReactNode };

export function EmptyState({ icon, title, text, children }: Props) {
  return (
    <div className="empty-state">
      <span className="empty-icon"><Icon name={icon} size={30}/></span>
      <h3>{title}</h3>
      <p>{text}</p>
      {children}
    </div>
  );
}
