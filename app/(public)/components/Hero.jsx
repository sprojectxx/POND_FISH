'use client';

import React from 'react';
import { ArrowRight } from './Icons';

export default function Hero() {
  return (
    <section id="home" className="pf-hero-full">
      <div className="pf-hero-bg">
        <picture>
          <source media="(min-width: 640px)" srcSet="https://pondfish-cdn.sprojectxx.workers.dev/fish-assets/banner.png" />
          <img
            src="https://pondfish-cdn.sprojectxx.workers.dev/fish-assets/banner_phone.png"
            alt="Fresh fish catch on lake"
            className="pf-hero-img"
            fetchpriority="high"
          />
        </picture>
        <div className="pf-hero-gradient" />
      </div>

      {/* Content Container (Layered above the background and gradient) */}
      <div className="pf-hero-content-wrap">
        <div className="pf-hero-copy">
          <p className="pf-hero-wordmark">
            <span className="pf-logo-pond">Pond</span><span className="pf-logo-fish">Fish</span>
          </p>
          <h1 className="pf-hero-title">
            Fresh <span className="pf-cyan">&amp;</span>
            <span className="pf-block-cyan">Live Fish</span>
          </h1>

          <div className="pf-hero-ctas">
            <a href="#fish-availability" className="pf-btn-primary">
              <span>See today&apos;s fish</span>
              <ArrowRight size={16} />
            </a>
            <a href="#how-it-works" className="pf-hero-how-link">
              How PondFish works
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
