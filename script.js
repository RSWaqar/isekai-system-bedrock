/* ISEKAI SYSTEM website interactions. No dependencies, no animation loops. */
(() => {
  'use strict';

  const root = document.documentElement;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const progress = document.querySelector('.scroll-progress span');
  const menuButton = document.querySelector('.menu-toggle');
  const nav = document.querySelector('.site-nav');

  // Reveal only after JavaScript confirms the observer is available.
  const revealItems = document.querySelectorAll('.reveal');
  if (!reduceMotion && 'IntersectionObserver' in window) {
    const revealObserver = new IntersectionObserver((entries, observer) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      }
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.08 });

    revealItems.forEach((item) => {
      item.classList.add('will-reveal');
      revealObserver.observe(item);
    });
  }

  // One passive scroll listener, one animation-frame update at a time.
  let progressFrame = 0;
  const updateProgress = () => {
    progressFrame = 0;
    if (!progress) return;
    const scrollable = document.documentElement.scrollHeight - window.innerHeight;
    const percentage = scrollable > 0 ? (window.scrollY / scrollable) * 100 : 0;
    progress.style.width = Math.min(100, Math.max(0, percentage)) + '%';
  };

  if (progress) {
    window.addEventListener('scroll', () => {
      if (progressFrame) return;
      progressFrame = window.requestAnimationFrame(updateProgress);
    }, { passive: true });
    window.addEventListener('resize', updateProgress, { passive: true });
    updateProgress();
  }

  // Small-screen navigation supports touch, keyboard and Escape.
  const closeMenu = (returnFocus = false) => {
    if (!menuButton || !nav) return;
    menuButton.setAttribute('aria-expanded', 'false');
    menuButton.setAttribute('aria-label', 'Open navigation');
    nav.classList.remove('is-open');
    if (returnFocus) menuButton.focus();
  };

  if (menuButton && nav) {
    menuButton.addEventListener('click', () => {
      const open = menuButton.getAttribute('aria-expanded') !== 'true';
      menuButton.setAttribute('aria-expanded', String(open));
      menuButton.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
      nav.classList.toggle('is-open', open);
    });

    nav.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => closeMenu());
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && nav.classList.contains('is-open')) {
        closeMenu(true);
      }
    });

    document.addEventListener('click', (event) => {
      if (nav.classList.contains('is-open') &&
          !nav.contains(event.target) &&
          !menuButton.contains(event.target)) {
        closeMenu();
      }
    });

    window.addEventListener('resize', () => {
      if (window.innerWidth > 700) closeMenu();
    }, { passive: true });
  }

  // Keep the cinematic captions readable with either portrait or landscape artwork.
  const cinematicImage = document.querySelector('.cinematic-image');
  const cinematicSection = document.querySelector('.cinematic');
  if (cinematicImage && cinematicSection) {
    const setArtworkLayout = () => {
      if (!cinematicImage.naturalWidth || !cinematicImage.naturalHeight) return;
      cinematicSection.classList.toggle(
        'is-landscape',
        cinematicImage.naturalWidth / cinematicImage.naturalHeight > 0.8
      );
    };
    if (cinematicImage.complete) setArtworkLayout();
    cinematicImage.addEventListener('load', setArtworkLayout);
    cinematicImage.addEventListener('error', () => {
      cinematicImage.hidden = true;
      cinematicSection.classList.add('artwork-unavailable');
    }, { once: true });
  }

  root.classList.add('js-ready');
})();
