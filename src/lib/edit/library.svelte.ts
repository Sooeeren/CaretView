// The signature library as reactive state (stored by images.ts in localStorage).

import { loadSignatures, saveSignatures } from './images';

class SignatureLibrary {
  /** PNG data URLs, newest first. */
  list = $state<string[]>(typeof localStorage === 'undefined' ? [] : loadSignatures());

  add(dataUrl: string) {
    this.list = [dataUrl, ...this.list].slice(0, 8);
    saveSignatures(this.list);
  }

  remove(i: number) {
    this.list = this.list.filter((_, k) => k !== i);
    saveSignatures(this.list);
  }
}

export const signatures = new SignatureLibrary();
