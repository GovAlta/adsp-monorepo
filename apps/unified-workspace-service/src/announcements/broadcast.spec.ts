import { compile } from 'handlebars';
import { broadcastNotificationType, toParagraphs } from './broadcast';

describe('toParagraphs', () => {
  it('splits the message into paragraphs at blank lines', () => {
    expect(toParagraphs('Hello,\n\nFirst.\n\nThanks')).toEqual([['Hello,'], ['First.'], ['Thanks']]);
  });

  it('keeps the lines of a paragraph, such as a list, together', () => {
    expect(toParagraphs('Do this\n- one\n- two\n\nThanks')).toEqual([['Do this', '- one', '- two'], ['Thanks']]);
  });

  it('treats Windows line endings the same way', () => {
    expect(toParagraphs('One\r\nTwo\r\n\r\nThree')).toEqual([['One', 'Two'], ['Three']]);
  });

  it('ignores extra blank lines and trailing whitespace', () => {
    expect(toParagraphs('\n\nOne\n  \n\n\nTwo\n\n')).toEqual([['One'], ['Two']]);
  });

  it('has no paragraphs for an empty message', () => {
    expect(toParagraphs('  \n ')).toEqual([]);
  });
});

describe('broadcastNotificationType', () => {
  const [event] = broadcastNotificationType.events;

  it('is an email-only type with no subscribers', () => {
    expect(broadcastNotificationType.channels).toEqual(['email']);
    expect(broadcastNotificationType.publicSubscribe).toBe(false);
    expect(broadcastNotificationType.manageSubscribe).toBe(false);
    expect(broadcastNotificationType.subscriberRoles).toEqual([]);
  });

  it('is triggered by the announcement-broadcast event', () => {
    expect(broadcastNotificationType.events).toHaveLength(1);
    expect(event).toMatchObject({ namespace: 'unified-workspace-service', name: 'announcement-broadcast' });
  });

  describe('email template', () => {
    const render = (template: string, payload: Record<string, unknown>) => compile(template)({ event: { payload } });
    const payload = {
      title: 'Keycloak upgrade',
      body: 'Action needed.',
      paragraphs: toParagraphs('Action needed.'),
      tenantName: 'Alpha',
    };

    it('puts the announcement title in the subject', () => {
      expect(render(event.templates.email.subject, payload)).toBe('Keycloak upgrade');
    });

    it('includes the announcement message and the tenant it is for', () => {
      expect(render(event.templates.email.body, payload)).toContain('Action needed.');
      expect(render(event.templates.email.subtitle, payload)).toContain('Alpha');
    });

    it('shows each paragraph separately, with line breaks inside a paragraph', () => {
      const rendered = render(event.templates.email.body, {
        ...payload,
        paragraphs: toParagraphs('Hello\n\nSteps:\n- one\n- two'),
      });

      expect(rendered.replace(/\s+/g, ' ')).toContain('<p>Hello</p><p>Steps:<br>- one<br>- two</p>');
    });

    it('escapes markup in the title and message', () => {
      const rendered = render(event.templates.email.body, {
        ...payload,
        paragraphs: toParagraphs('<script>alert(1)</script>'),
      });

      expect(rendered).not.toContain('<script>');
      expect(rendered).toContain('&lt;script&gt;');
    });
  });
});
