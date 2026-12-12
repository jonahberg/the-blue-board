// @vitest-environment jsdom
/**
 * Sending the "Stay in the loop" sign-up (`src/app/features/WaitlistDialog.tsx`) against a stubbed
 * /api/waitlist:
 *   - an address the list cannot store comes back as a 400 in plain words, and the dialog shows
 *     those words, not a generic "try again" (Dec 2026).
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import WaitlistDialog from '../src/app/features/WaitlistDialog';
import { resetEngagement } from '../src/app/state/engagement';
import { UiProvider, useUi } from '../src/app/state/ui';
import type { UiValue } from '../src/app/state/ui';
import { UNSUPPORTED_EMAIL_MESSAGE } from '../src/lib/waitlist-email.js';

const TITLE = /Stay in the loop/;

let ui: UiValue | null = null;
function Probe() {
  ui = useUi();
  return null;
}

const fetchMock = vi.fn();
const waitlistPosts = () => fetchMock.mock.calls.filter(([url]) => url === '/api/waitlist');

function answer(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

async function openWaitlist() {
  await act(async () => {
    render(
      <UiProvider>
        <Probe />
        <WaitlistDialog />
      </UiProvider>,
    );
  });
  await act(async () => ui!.setWaitlistOpen(true));
  expect(screen.getByRole('dialog', { name: TITLE })).toBeTruthy();
}

const emailField = () => screen.getByPlaceholderText('Email') as HTMLInputElement;

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('bb-visited', '1');
  localStorage.setItem('bb-onboarded', '1');
  resetEngagement();
  window.history.replaceState(null, '', '/');
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetEngagement();
  localStorage.clear();
  ui = null;
});

describe('WaitlistDialog: one sign-up at a time', () => {
  it('a double Enter sends one request', async () => {
    let finish: (value: unknown) => void = () => {};
    fetchMock.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await openWaitlist();
    fireEvent.change(emailField(), { target: { value: 'dana@example.com' } });
    // Both in the same tick: the second arrives before React has re-rendered with `submitting`.
    await act(async () => {
      fireEvent.keyDown(emailField(), { key: 'Enter' });
      fireEvent.keyDown(emailField(), { key: 'Enter' });
    });
    expect(waitlistPosts()).toHaveLength(1);
    await act(async () => {
      finish(answer(200, { success: true }));
    });
    expect(screen.getByText(/on the list/)).toBeTruthy();
    expect(waitlistPosts()).toHaveLength(1);
  });

  it('Enter and a click on the button together send one request', async () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    await openWaitlist();
    fireEvent.change(emailField(), { target: { value: 'dana@example.com' } });
    await act(async () => {
      fireEvent.keyDown(emailField(), { key: 'Enter' });
      fireEvent.click(screen.getByRole('button', { name: 'Stay in the Loop' }));
    });
    expect(waitlistPosts()).toHaveLength(1);
  });

  it('after an answer that is not a sign-up, the next submit goes through', async () => {
    fetchMock.mockResolvedValueOnce(answer(500, { error: 'Something went wrong — please try again' }));
    fetchMock.mockResolvedValueOnce(answer(200, { success: true }));
    await openWaitlist();
    fireEvent.change(emailField(), { target: { value: 'dana@example.com' } });
    await act(async () => {
      fireEvent.keyDown(emailField(), { key: 'Enter' });
    });
    expect(screen.getByRole('alert').textContent).toBe('Something went wrong — please try again');
    await act(async () => {
      fireEvent.keyDown(emailField(), { key: 'Enter' });
    });
    expect(waitlistPosts()).toHaveLength(2);
    expect(screen.getByText(/on the list/)).toBeTruthy();
  });
});

describe('WaitlistDialog: what the server says about an address', () => {
  it('shows the plain-words 400 for an address the list cannot store', async () => {
    fetchMock.mockResolvedValue(answer(400, { error: UNSUPPORTED_EMAIL_MESSAGE }));
    await openWaitlist();
    fireEvent.change(emailField(), { target: { value: "pat.o'neil@example.com" } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Stay in the Loop' }));
    });
    expect(waitlistPosts()).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toBe(UNSUPPORTED_EMAIL_MESSAGE);
    // Still open, still asking: nothing was stored, so nothing is marked as signed up.
    expect(screen.getByRole('dialog', { name: TITLE })).toBeTruthy();
    expect(localStorage.getItem('bb_waitlist_submitted')).toBeNull();
  });
});
