import { SCENES } from '../config/constants';
import { getStore, type ImportMode } from '../storage/store';
import { drawAvatar } from '../ui/Avatar';
import {
  choiceDialog,
  confirmDialog,
  copyDialog,
  exportDialog,
  importDialog,
  profileDialog,
} from '../ui/Dialog';
import { compareProfiles } from '../logic/profile';
import { StubScene, type StubAction } from './BaseScene';

function duration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  const h = Math.floor(minutes / 60);
  return h > 0 ? `${h}h ${String(minutes % 60).padStart(2, '0')}m` : `${minutes}m`;
}

const day = (ms: number): string =>
  new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

export class ProfileScene extends StubScene {
  constructor() {
    super(SCENES.profile, { heading: 'Profile', blurb: '', milestone: '' });
  }

  protected override headingFor(): string {
    return getStore().activeProfile?.name ?? 'Profile';
  }

  protected override blurbFor(): string {
    const store = getStore();
    const p = store.activeProfile;
    if (p === null) return 'No profile yet.';
    const escapes = p.history.filter((r) => r.outcome === 'escaped').length;
    const lines = [
      `Tier ${p.currentTier} · unlocked up to Tier ${p.unlockedTier}`,
      `Heists played ${p.heistsPlayed} · escapes in the last ${p.history.length}: ${escapes}`,
      `Play time ${duration(p.totalPlayMs)} · Daily streak ${p.daily.streak} (best ${p.daily.bestStreak})`,
      `Created ${day(p.createdAt)} · last played ${day(p.lastPlayedAt)}`,
      'Saves live in this browser on this site. Use Export and Import to move between devices.',
    ];
    if (!store.persistent)
      lines.push("This browser isn't keeping data: export before you close the tab.");
    return lines.join('\n');
  }

  protected override actions(): StubAction[] {
    const store = getStore();
    const profile = store.activeProfile;
    if (profile === null) return [];
    const palette = this.palette;
    return [
      {
        label: 'Edit name & look',
        icon: (g, cx, cy, r) => {
          drawAvatar(g, profile.avatar, cx, cy, r, palette.playerEdge);
        },
        onPress: () => {
          void profileDialog({
            title: 'Edit profile',
            name: profile.name,
            avatar: profile.avatar,
            confirmLabel: 'Save',
            cancellable: true,
          }).then((result) => {
            if (result === null || result === 'extra') return;
            store.editProfile(profile.id, result.name, result.avatar);
            this.refresh();
          });
        },
      },
      {
        label: 'Export save',
        variant: 'primary',
        onPress: () => {
          const bundle = store.exportActive();
          if (bundle !== null) void exportDialog(bundle, profile.name);
        },
      },
      {
        label: 'Import save',
        onPress: () => {
          const modes: ImportMode[] = store.canAddProfile
            ? ['merge', 'replace', 'new']
            : ['merge', 'replace'];
          void importDialog(modes, (text) => store.previewImport(text)).then(async (choice) => {
            if (choice === null) return;
            if (choice.mode === 'replace') {
              const ok = await confirmDialog(
                `Replace ${profile.name}?`,
                `${profile.name}'s progress on this device will be overwritten by ${choice.result.summary.name}'s save. Export first if you want to keep it.`,
                'Replace',
                true,
              );
              if (!ok) return;
            }
            store.applyImport(choice.result.profile, choice.mode);
            this.refresh();
          });
        },
      },
      {
        label: 'Compare with another profile',
        onPress: () => {
          const others = store.profiles.filter((x) => x.id !== profile.id);
          if (others.length === 0) return;
          void choiceDialog(
            'Compare profiles',
            `Compare ${profile.name} with…`,
            others.map((o) => ({ label: o.name, value: o.id })),
          ).then((id) => {
            if (id === null) return;
            const other = store.profiles.find((x) => x.id === id);
            if (other === undefined) return;
            const c = compareProfiles(profile, other);
            const lines = [
              `${c.name}: ${c.mineHeists} heists · ${c.mineDays} Daily days`,
              `${c.otherName}: ${c.theirHeists} heists · ${c.theirDays} Daily days`,
              `Shared Daily days: ${c.sharedDays}`,
              ...c.tiers.map((t) => `Tier ${t.tier}: ${t.mine ?? '–'} vs ${t.theirs ?? '–'}`),
            ];
            void copyDialog(
              'Profile comparison',
              `Best scores: ${c.name} vs ${c.otherName}.`,
              lines.join('\n'),
            );
          });
        },
      },
      {
        label: 'Switch profile',
        onPress: () => {
          this.go(SCENES.profilePicker);
        },
      },
    ];
  }
}
