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

  // The descent is one long, sticky scene. Scroll position advances the artwork and its three lore fragments.
  const cinematic = document.querySelector('.cinematic');
  const cinematicArt = document.querySelector('.cinematic-image');
  const cinematicCaptions = cinematic ? [...cinematic.querySelectorAll('.cinematic-caption[data-chapter]')] : [];
  const particleField = cinematic ? cinematic.querySelector('.cinematic-particles') : null;

  if (cinematic && cinematicArt) {
    if (particleField && !reduceMotion) {
      const particleCount = window.matchMedia('(max-width: 700px)').matches ? 16 : 30;
      for (let i = 0; i < particleCount; i += 1) {
        const particle = document.createElement('span');
        particle.className = 'cinematic-particle';
        particle.style.setProperty('--particle-x', (4 + Math.random() * 92).toFixed(2) + '%');
        particle.style.setProperty('--particle-size', (2 + Math.random() * 3).toFixed(1) + 'px');
        particle.style.setProperty('--particle-duration', (8 + Math.random() * 10).toFixed(2) + 's');
        particle.style.setProperty('--particle-delay', (-Math.random() * 16).toFixed(2) + 's');
        particle.style.setProperty('--particle-drift', (Math.random() * 90 - 45).toFixed(1) + 'px');
        particleField.appendChild(particle);
      }
    }

    const updateDescent = () => {
      const rect = cinematic.getBoundingClientRect();
      const range = Math.max(1, cinematic.offsetHeight - window.innerHeight);
      const progress = Math.min(1, Math.max(0, -rect.top / range));
      const inView = rect.bottom > 0 && rect.top < window.innerHeight;
      cinematic.classList.toggle('is-active', inView);
      cinematic.classList.toggle('is-breach', progress > 0.68);
      cinematic.style.setProperty('--descent-progress', progress.toFixed(4));

      // The image stays full-screen while its crop travels through the artwork.
      cinematicArt.style.objectPosition = '50% ' + (10 + progress * 80).toFixed(1) + '%';

      if (cinematicCaptions.length) {
        const chapter = Math.min(cinematicCaptions.length - 1, Math.floor(progress * cinematicCaptions.length));
        cinematicCaptions.forEach((caption, index) => {
          caption.classList.toggle('is-active', index === chapter);
        });
        const readout = cinematic.querySelector('.descent-readout');
        if (readout) readout.textContent = 'FRAGMENT ' + String(chapter + 1).padStart(2, '0') + ' / ' + String(cinematicCaptions.length).padStart(2, '0');
        cinematic.querySelectorAll('.descent-track i').forEach((segment, index) => {
          segment.classList.toggle('is-current', index === chapter);
        });
      }
    };

    updateDescent();
    let descentFrame = 0;
    window.addEventListener('scroll', () => {
      if (descentFrame) return;
      descentFrame = window.requestAnimationFrame(() => {
        descentFrame = 0;
        updateDescent();
      });
    }, { passive: true });
    window.addEventListener('resize', updateDescent, { passive: true });
  }

  // Let the visitor manually trigger a brief system breach.
  const breachButton = document.querySelector('.descent-trigger');
  if (breachButton && cinematic) {
    breachButton.addEventListener('click', () => {
      const active = breachButton.getAttribute('aria-pressed') !== 'true';
      breachButton.setAttribute('aria-pressed', String(active));
      breachButton.textContent = active ? 'SIGNAL ACCEPTED' : 'ACKNOWLEDGE';
      cinematic.classList.toggle('manual-breach', active);
    });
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
