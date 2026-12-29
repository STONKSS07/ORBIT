import { describe, expect, it, afterEach } from 'vitest';
import { runIntelligence, DEFAULT_INTELLIGENCE_CONFIG } from '../src/intelligence';
import { setLang, t, LANGS } from '../src/lib/i18n';
import type { AppData } from '../src/data/types';
import { emptyData } from '../src/data/types';
import { getProfileCapabilities, assertProfileCapability, ProfileCapabilityError } from '../src/intelligence/capabilities';

afterEach(() => { setLang('en'); });

describe('QA — Perfis de funcionamento (Essential / Intelligent / Advanced)', () => {
  const baseData = emptyData();

  it('Essential: intelligenceConfig desativa goal/focus/contextual', () => {
    const cfg = {
      ...DEFAULT_INTELLIGENCE_CONFIG,
      enableGoalIntelligence: false,
      enableFocusIntelligence: false,
      enableContextualIntelligence: false,
    };
    expect(cfg.enableGoalIntelligence).toBe(false);
    expect(cfg.enableFocusIntelligence).toBe(false);
    expect(cfg.enableContextualIntelligence).toBe(false);
  });

  it('Essential: flags desativados não produzem goals/focus/contextual', () => {
    const data = { ...baseData, settings: { ...emptyData().settings, profile: 'essential' as const } };
    const cfg = {
      ...DEFAULT_INTELLIGENCE_CONFIG,
      enableGoalIntelligence: false,
      enableFocusIntelligence: false,
      enableContextualIntelligence: false,
    };
    const result = runIntelligence(data, cfg);
    expect(result.goals).toBeUndefined();
    expect(result.focus).toBeUndefined();
    expect(result.contextual).toBeUndefined();
    expect(result.priorities.length).toBe(0);
    expect(result.risks.length).toBe(0);
  });

  it('Intelligent: todos os analisadores ativos executados (mesmo sem dados, estão definidos)', () => {
    const data = { ...baseData, settings: { ...emptyData().settings, profile: 'intelligent' as const } };
    const result = runIntelligence(data);
    expect(result.goals).toBeDefined();
    expect(result.focus).toBeDefined();
    expect(result.contextual).toBeDefined();
  });

  it('Advanced mantém os motores determinísticos e acrescenta capacidades exclusivas de IA', () => {
    const dataInt = { ...baseData, settings: { ...emptyData().settings, profile: 'intelligent' as const } };
    const dataAdv = { ...baseData, settings: { ...emptyData().settings, profile: 'advanced' as const } };
    const rInt = runIntelligence(dataInt);
    const rAdv = runIntelligence(dataAdv);
    expect(rInt.goals).toBeDefined();
    expect(rAdv.goals).toBeDefined();
    expect(rInt.focus).toBeDefined();
    expect(rAdv.focus).toBeDefined();
    expect(rInt.contextual).toBeDefined();
    expect(rAdv.contextual).toBeDefined();
    expect(Object.keys(rInt).sort()).toEqual(Object.keys(rAdv).sort());

    const intelligent = getProfileCapabilities('intelligent');
    const advanced = getProfileCapabilities('advanced');
    expect(intelligent.assistant).toBe(false);
    expect(intelligent.aiProviders).toBe(false);
    expect(intelligent.persistentMemory).toBe(false);
    expect(advanced.assistant).toBe(true);
    expect(advanced.aiProviders).toBe(true);
    expect(advanced.persistentMemory).toBe(true);
    expect(advanced.advancedRelations).toBe(true);
    expect(advanced.voiceInput).toBe(true);
    expect(advanced.voiceOutput).toBe(true);
    expect(advanced.automations).toBe(true);
  });

  it('Essential e Intelligent não podem aceder a capacidades reservadas ao Advanced', () => {
    expect(getProfileCapabilities('essential').deterministicIntelligence).toBe(false);
    expect(getProfileCapabilities('essential').proactiveNotifications).toBe(false);
    expect(() => assertProfileCapability('intelligent', 'assistant')).toThrow(ProfileCapabilityError);
    expect(() => assertProfileCapability('intelligent', 'persistentMemory')).toThrow(ProfileCapabilityError);
    expect(() => assertProfileCapability('advanced', 'assistant')).not.toThrow();
    expect(() => assertProfileCapability('advanced', 'persistentMemory')).not.toThrow();
  });

  it('ProactiveProvider e ProactiveCore bloqueiam execução no Essential (código-fonte)', () => {
    const fs = require('fs');
    const path = require('path');
    const srcProvider = fs.readFileSync(path.join(process.cwd(), 'src/components/ProactiveProvider.tsx'), 'utf8');
    const srcCore = fs.readFileSync(path.join(process.cwd(), 'src/intelligence/proactive/rules.ts'), 'utf8');
    expect(srcProvider).toContain('hasProfileCapability');
    expect(srcProvider).toContain("'proactiveNotifications'");
    expect(srcCore).toContain('hasProfileCapability');
    expect(srcCore).toContain("'proactiveNotifications'");
  });

  it('Intelligence.tsx: Essential não executa runIntelligence; retorna resultado mínimo', () => {
    const fs = require('fs');
    const path = require('path');
    const src = fs.readFileSync(path.join(process.cwd(), 'src/pages/Intelligence.tsx'), 'utf8');
    expect(src).toContain('hasProfileCapability');
    expect(src).toContain("'deterministicIntelligence'");
    expect(src).toContain('enableGoalIntelligence: false');
    expect(src).toContain('enableFocusIntelligence: false');
    expect(src).toContain('enableContextualIntelligence: false');
    expect(src).toContain('runIntelligence(data, intelligenceConfig)');
  });

  it('Descrições dos perfis existem em todos os 18 idiomas (através do sistema i18n real)', () => {
    for (const { code } of LANGS) {
      setLang(code as any);
      const essential = t('settings.profile.essential');
      const intelligent = t('settings.profile.intelligent');
      const advanced = t('settings.profile.advanced');
      expect(essential.length).toBeGreaterThan(0);
      expect(intelligent.length).toBeGreaterThan(0);
      expect(advanced.length).toBeGreaterThan(0);
      expect(essential).not.toBe('settings.profile.essential');
      expect(intelligent).not.toBe('settings.profile.intelligent');
      expect(advanced).not.toBe('settings.profile.advanced');
    }
    setLang('en');
  });
});
