import styles from '../fish/catalogue.module.css';

export default function FishCardSkeleton() {
  return (
    <div className={styles.card}>
      <div className={styles.photo} />
      <div className={styles.skeletonBody}>
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}
