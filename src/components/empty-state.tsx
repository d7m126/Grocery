import styles from "./empty-state.module.css";

/** A short message in a card, with an optional icon and action. */
export function EmptyState({
  title,
  text,
  icon,
  children,
}: Readonly<{
  title: string;
  text: string;
  icon?: React.ReactNode;
  children?: React.ReactNode;
}>) {
  return (
    <div className={styles.card}>
      {icon && <div className={styles.icon}>{icon}</div>}
      <h2 className={styles.title}>{title}</h2>
      <p className={styles.text}>{text}</p>
      {children && <div className={styles.actions}>{children}</div>}
    </div>
  );
}
