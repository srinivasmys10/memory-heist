import { SAVE, SCENES } from '../config/constants';
import { AVATAR_SHAPES, DEFAULT_AVATAR, type ProfileSave } from '../logic/profile';
import { getStore } from '../storage/store';
import { drawAvatar } from '../ui/Avatar';
import { choiceDialog, confirmDialog, importDialog, profileDialog } from '../ui/Dialog';
import { StubScene, type StubAction } from './BaseScene';

function readFirstRun(data: object): boolean {
  return 'firstRun' in data && data.firstRun === true;
}

/** "Who's playing?": up to 4 local profiles; first launch creates one. */
export class ProfilePickerScene extends StubScene {
  private firstRun = false;

  constructor() {
    super(SCENES.profilePicker, {
      heading: "Who's playing?",
      blurb: '',
      milestone: '',
    });
  }

  protected override headingFor(data: object): string {
    this.firstRun = readFirstRun(data) || getStore().profiles.length === 0;
    return this.firstRun ? 'Welcome to Memory Heist' : "Who's playing?";
  }

  protected override blurbFor(): string {
    const store = getStore();
    const lines = this.firstRun
      ? ['Create a profile to keep your progress on this device. You can add up to 4.']
      : [
          `${store.profiles.length} of ${SAVE.maxProfiles} profiles on this device. Tap one to play, rename or delete it.`,
        ];
    if (!store.persistent)
      lines.push(
        "This browser isn't keeping data, so export your save from Profile before you leave.",
      );
    return lines.join('\n');
  }

  protected override build(data: object): void {
    super.build(data);
    if (this.firstRun) {
      // Open the create dialog straight away on first launch.
      this.time.delayedCall(this.reducedMotion ? 0 : 400, () => {
        void this.newProfile();
      });
    }
  }

  protected override actions(): StubAction[] {
    const store = getStore();
    const p = this.palette;
    const list: StubAction[] = store.profiles.map((profile) => ({
      label: `${profile.name} · Tier ${profile.currentTier} (up to ${profile.unlockedTier} unlocked)${profile.id === store.activeProfile?.id ? ' ✓' : ''}`,
      variant: profile.id === store.activeProfile?.id ? 'primary' : 'secondary',
      icon: (g, cx, cy, r) => {
        drawAvatar(g, profile.avatar, cx, cy, r, p.playerEdge);
      },
      onPress: () => {
        void this.manage(profile);
      },
    }));
    if (store.canAddProfile) {
      list.push({
        label: 'Add profile',
        onPress: () => {
          void this.newProfile();
        },
      });
      list.push({
        label: 'Import save as profile',
        onPress: () => {
          void this.importNew();
        },
      });
    }
    return list;
  }

  protected override back(): void {
    if (getStore().activeProfile === null) {
      void this.newProfile();
      return;
    }
    this.go(SCENES.title);
  }

  private async newProfile(): Promise<void> {
    const store = getStore();
    const used = new Set(store.profiles.map((x) => x.avatar.shape));
    const shape = AVATAR_SHAPES.find((s) => !used.has(s)) ?? DEFAULT_AVATAR.shape;
    const first = store.profiles.length === 0;
    const result = await profileDialog({
      title: first ? 'Create your profile' : 'New profile',
      ...(first ? { intro: 'Pick a name and a look. You can change both later.' } : {}),
      name: '',
      avatar: { shape, color: store.profiles.length % 6 },
      confirmLabel: 'Create profile',
      ...(first ? { extraLabel: 'Import a save instead' } : {}),
      cancellable: !first,
    });
    if (result === 'extra') {
      await this.importNew();
      if (getStore().profiles.length === 0) void this.newProfile();
      return;
    }
    if (result === null) return;
    store.createProfile(result.name, result.avatar);
    this.go(SCENES.title);
  }

  private async importNew(): Promise<void> {
    const store = getStore();
    const choice = await importDialog(['new'], (text) => store.previewImport(text));
    if (choice === null) return;
    store.applyImport(choice.result.profile, 'new');
    this.go(SCENES.title);
  }

  private async manage(profile: ProfileSave): Promise<void> {
    const store = getStore();
    const action = await choiceDialog(
      profile.name,
      `Tier ${profile.currentTier} · ${profile.heistsPlayed} heists played`,
      [
        { label: `Play as ${profile.name}`, value: 'play', variant: 'primary' },
        { label: 'Rename / change look', value: 'edit' },
        { label: 'Delete', value: 'delete', variant: 'danger' },
      ] as const,
    );
    if (action === 'play') {
      store.selectProfile(profile.id);
      this.go(SCENES.title);
    } else if (action === 'edit') {
      const result = await profileDialog({
        title: 'Edit profile',
        name: profile.name,
        avatar: profile.avatar,
        confirmLabel: 'Save',
        cancellable: true,
      });
      if (result === null || result === 'extra') return;
      store.editProfile(profile.id, result.name, result.avatar);
      this.refresh();
    } else if (action === 'delete') {
      const ok = await confirmDialog(
        `Delete ${profile.name}?`,
        `This removes ${profile.name}'s progress from this device. Export the save first (Profile, Export save) if you might want it back.`,
        'Delete profile',
        true,
      );
      if (!ok) return;
      store.deleteProfile(profile.id);
      if (store.profiles.length === 0) this.scene.restart({ firstRun: true });
      else this.refresh();
    }
  }
}
