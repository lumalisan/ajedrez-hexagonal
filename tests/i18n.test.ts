import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  gameText,
  getLanguage,
  LANGUAGE_KEY,
  preferredLanguage,
  setLanguage,
  subscribeLanguage,
  t,
} from '../src/i18n';
import messages from '../src/i18n/messages.en.json';
import english from '../src/i18n/en.json';
import { PROGRESSION_ACHIEVEMENTS } from '../src/progression-catalog';
import { RULE_SECTIONS } from '../src/rules-content';
import { RULE_SEQUENCES } from '../src/rules-sequences';
import { STORY_CHAPTERS } from '../src/story-content';
import { TUTORIAL_STEPS } from '../src/tutorial';
import { PIECE_NAMES } from '../src/engine';

afterEach(() => {
  setLanguage('es');
  vi.unstubAllGlobals();
});

describe('idioma de la interfaz', () => {
  it('prioriza la elección guardada, detecta variantes regionales y vuelve al español', () => {
    expect(preferredLanguage('es', ['en-US'])).toBe('es');
    expect(preferredLanguage(null, ['en-GB'])).toBe('en');
    expect(preferredLanguage('fr', ['de', 'es-MX', 'en'])).toBe('es');
    expect(preferredLanguage(null, ['fr'])).toBe('es');
  });
  it('notifica el cambio, recuerda la elección y tolera almacenamiento desactivado', () => {
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', { setItem });
    const listener = vi.fn();
    const unsubscribe = subscribeLanguage(listener);
    setLanguage('en');
    expect(setItem).toHaveBeenCalledWith(LANGUAGE_KEY, 'en');
    expect(listener).toHaveBeenCalledOnce();
    expect(t('Nueva partida')).toBe('New match');
    expect(t`Abrir perfil de ${'Corona'}`).toBe('Open profile for Corona');
    expect(t('Un texto nuevo')).toBe('Un texto nuevo');
    unsubscribe();
    setItem.mockImplementation(() => {
      throw new Error('Storage disabled');
    });
    setLanguage('es');
    expect(getLanguage()).toBe('es');
    expect(t('Nueva partida')).toBe('Nueva partida');
    expect(listener).toHaveBeenCalledOnce();
  });
  it('mantiene los parámetros de las traducciones', () => {
    const parameters = (value: string) => (value.match(/\{\d+\}/g) ?? []).sort();
    for (const [key, value] of Object.entries({ ...messages, ...english })) {
      expect(parameters(value), key).toEqual(parameters(key));
    }
  });
  it('cubre el contenido del manual, las demostraciones, el tutorial, el relato y los logros', () => {
    const copy = [
      ...Object.values(PIECE_NAMES),
      ...PROGRESSION_ACHIEVEMENTS.flatMap((entry) => [entry.title, entry.description]),
      ...TUTORIAL_STEPS.flatMap((step) => [step.title, step.instruction, ...step.paragraphs]),
      ...STORY_CHAPTERS.flatMap((chapter) => [
        chapter.title,
        ...chapter.paragraphs.flat().map((run) => run.text),
      ]),
      ...Object.values(RULE_SEQUENCES)
        .flat()
        .flatMap((sequence) => sequence.steps.map((step) => step.label)),
      ...RULE_SECTIONS.flatMap((section) => [
        section.title,
        section.label,
        ...section.paragraphs.flatMap((p) =>
          typeof p === 'string' ? [p] : [p.text, ...(p.columns ?? []), ...(p.rows?.flat() ?? [])],
        ),
      ]),
    ];
    setLanguage('en');
    const unchanged = copy.filter(
      (text) =>
        /[a-záéíóúñ]/i.test(text) &&
        !['Hexfortia', 'Don’t stop me now'].includes(text.trim()) &&
        !/^\d+ XP$/.test(text) &&
        t(text) === text,
    );
    expect([...new Set(unchanged)]).toEqual([]);
  });
  it('presenta las órdenes y registros anteriores sin traducir el nombre del ganador', () => {
    setLanguage('en');
    expect(gameText('Tanque disparó contra Caza.')).toBe('Tank fired at Fighter.');
    expect(gameText('Asaltador avanzó a [+1, -2] 1 baja.')).toBe(
      'Raider advanced to [+1, -2] 1 casualty.',
    );
    expect(gameText('Tanque disparó contra Fortaleza Fortaleza: −1 HP.')).toBe(
      'Tank fired at Fortress Fortress: −1 HP.',
    );
    expect(gameText('Dron atacará Caza en [+0, +2]')).toBe('Drone will attack Fighter at [+0, +2]');
    expect(gameText('Corona vence · rendición rival')).toBe('Corona wins · opponent resigned');
    expect(gameText('Cañón orientado hacia NO')).toBe('Cannon aimed at NW');
  });
});
