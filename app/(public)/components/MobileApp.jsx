const androidUrl = downloadUrl(process.env.NEXT_PUBLIC_ANDROID_DOWNLOAD_URL);
const iosUrl = downloadUrl(process.env.NEXT_PUBLIC_IOS_DOWNLOAD_URL);

function downloadUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function DownloadIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3v11m-4-4 4 4 4-4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />
    </svg>
  );
}

export default function MobileApp() {
  const androidContent = <><DownloadIcon /><span>Download for Android</span></>;

  return (
    <section id="mobile-app" style={{ padding: '48px 0', backgroundColor: '#fff', borderBottom: '1px solid #e2e8f0' }}>
      <div className="pf-container">
        <div className="pf-app-banner">
          <h2 style={{ fontSize: 'clamp(24px, 4vw, 32px)', fontWeight: 900, color: '#fff', margin: '0 0 12px' }}>
            PondFish mobile app
          </h2>
          <p style={{ margin: 0, color: '#cbd5e1', lineHeight: 1.6 }}>
            Browse fish, check your wallet balance, and show your pickup QR at the counter.
          </p>
          <div className="pf-app-actions" role="group" aria-label="App downloads">
            {androidUrl
              ? <a className="pf-app-download" href={androidUrl}>{androidContent}</a>
              : <button type="button" className="pf-app-download" disabled aria-describedby="android-download-status">{androidContent}</button>}
            {iosUrl
              ? <a className="pf-app-ios" href={iosUrl}>Download for iOS</a>
              : <span className="pf-app-ios">iOS App Coming Soon</span>}
          </div>
          {!androidUrl && <p id="android-download-status" className="pf-app-download-note">Android download link coming soon.</p>}
        </div>
      </div>
    </section>
  );
}
