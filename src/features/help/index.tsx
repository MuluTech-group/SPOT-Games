import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { Icon, type IconName } from '../../components/Icon';
import { GUIDES, TROUBLESHOOTING } from './helpData';
import './help.css';

const GUIDE_ICONS: Record<string, IconName> = { checkin: 'check-in', host: 'microphone', leader: 'users' };

/** Public /help page with short, printable guides for Check-in, Host, and Leader roles. */
export default function HelpPage() {
  const { hash } = useLocation();

  useEffect(() => {
    if (!hash) return;
    const id = hash.replace(/^#/, '');
    const el = document.getElementById(id);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView();
    }
  }, [hash]);

  return (
    <section className="page help-page" data-testid="help-page">
      <div className="help-top">
        <div>
          <h1><Icon name="help" size={28} /> Quick guides</h1>
          <p className="muted">Short instructions for volunteers and team leaders. Each guide prints on one page.</p>
        </div>
        <div className="help-actions">
          <button type="button" className="btn btn-primary" onClick={() => window.print()}>
            Print
          </button>
        </div>
      </div>

      <nav className="help-nav" aria-label="Jump to guide">
        <a href="#checkin">Check-in</a>
        <a href="#host">Host</a>
        <a href="#leader">Leader</a>
        <a href="#troubleshooting">When something goes wrong</a>
      </nav>

      {GUIDES.map((guide) => (
        <article key={guide.id} id={guide.id} className="help-card help-guide" aria-labelledby={'help-title-' + guide.id}>
          <h2 id={'help-title-' + guide.id}>
            <span className="help-card-icon">
              <Icon name={GUIDE_ICONS[guide.id] ?? 'help'} size={20} />
            </span>
            {guide.title}
          </h2>
          <p className="muted help-subtitle">{guide.subtitle}</p>
          <ol className="help-steps">
            {guide.steps.map((step, index) => (
              <li key={index}>
                <strong>{step.lead}</strong> {step.text}
              </li>
            ))}
          </ol>
        </article>
      ))}

      <article id="troubleshooting" className="help-card help-trouble" aria-labelledby="help-title-trouble">
        <h2 id="help-title-trouble">
          <span className="help-card-icon">
            <Icon name="help" size={20} />
          </span>
          When something goes wrong
        </h2>
        <dl className="help-dl">
          {TROUBLESHOOTING.map((item) => (
            <div key={item.problem} className="help-dl-row">
              <dt>{item.problem}</dt>
              <dd>{item.fix}</dd>
            </div>
          ))}
        </dl>
      </article>
    </section>
  );
}
