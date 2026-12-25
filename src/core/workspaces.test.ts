import { describe, expect, it } from 'vitest';
import { leftOutSql } from './pack';
import { BUILD_PANELS, goTo, PANEL_IDS, showAnswers, showPanel, showSettings, startPlace, stepBack } from './workspaces';

describe('Workspaces', () => {
  it('starts in Explore, on the dashboard', () => {
    expect(startPlace()).toMatchObject({ workspace: 'explore', panel: 'dashboard', focus: false });
  });
  it('has every Panel in Build, apart from the dashboard', () => {
    expect([...BUILD_PANELS.map((p) => p.id), 'dashboard', 'privacy'].sort()).toEqual([...PANEL_IDS].sort());
  });
  it('comes back to the Build tab that was open', () => {
    const at = goTo(goTo(showPanel(startPlace(), 'profile'), 'explore'), 'build');
    expect(at).toMatchObject({ workspace: 'build', panel: 'profile' });
  });
  it('opens Brief on the dashboard alone, with the answers beside it once asked for, and Esc folds them', () => {
    const brief = goTo(startPlace(), 'brief');
    expect(brief).toMatchObject({ workspace: 'brief', panel: 'dashboard', answersOpen: false });
    const open = showAnswers(brief, true);
    expect(open).toMatchObject({ workspace: 'brief', panel: 'dashboard', answersOpen: true });
    expect(stepBack(open)).toEqual(brief);
    expect(showAnswers(open, false)).toEqual(brief);
    expect(showPanel(open, 'dashboard')).toMatchObject({ workspace: 'brief', answersOpen: true });
  });
  it('leaves Focus mode before it folds the answers, and has none in Build', () => {
    const at = { ...showAnswers(goTo(startPlace(), 'brief'), true), focus: true };
    expect(stepBack(at)).toMatchObject({ focus: false, answersOpen: true });
    expect(goTo(at, 'build').focus).toBe(false);
    expect(goTo(at, 'explore').focus).toBe(true);
    expect(showAnswers(at, true).focus).toBe(false);
  });
  it('opens the settings over any workspace, and goes back to it', () => {
    const at = goTo(startPlace(), 'build');
    const open = showSettings(at, 'privacy');
    expect(open).toMatchObject({ workspace: 'build', panel: 'summary', settings: 'privacy' });
    expect(stepBack(open)).toEqual(at);
    expect(goTo(open, 'explore').settings).toBeNull();
  });
  it('Esc does nothing in Explore', () => {
    const at = startPlace();
    expect(stepBack(at)).toBe(at);
  });
});

describe('Build', () => {
  it('opens on the review, and goes back to its tab after a look at privacy', () => {
    const at = goTo(startPlace(), 'build');
    expect(at.panel).toBe('summary');
    const aside = showPanel(showPanel(at, 'sql'), 'privacy');
    expect(aside).toMatchObject({ workspace: 'build', panel: 'privacy' });
    expect(goTo(goTo(aside, 'explore'), 'build').panel).toBe('sql');
  });
  it('asks for the rows a view leaves out, copies included', () => {
    expect(leftOutSql('loans', ['id', 'a "b"'])).toBe('SELECT "id", "a ""b"""\nFROM raw\nEXCEPT ALL\nSELECT "id", "a ""b"""\nFROM "loans"');
  });
});
