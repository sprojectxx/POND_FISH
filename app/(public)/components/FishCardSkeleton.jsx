import styles from '../fish/catalogue.module.css';

export default function FishCardSkeleton({ offer = false }) {
  return (
    <div aria-hidden="true" className={offer ? styles.card + ' ' + styles.featuredCard : styles.card}>
      <div className={styles.photo} />
      <div className={styles.skeletonBody}>
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}
