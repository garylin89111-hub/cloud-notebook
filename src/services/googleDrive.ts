import { Note, GoogleUser } from '../types';

declare global {
  interface Window {
    gapi: any;
    google: any;
  }
}

const DRIVE_FOLDER_NAME = 'CloudNotes_Backup';
const DATA_FILE_NAME = 'CloudNotes_Data.json';

const GOOGLE_CLIENT_ID = '181448808743-ngni7f8idk0t33s2b5h38sed4ivhfvsu.apps.googleusercontent.com';
const GOOGLE_API_KEY = 'AIzaSyATYfAd2k7Q0Im8XPeWx7X3maGdp0RD7Kc';

export class GoogleDriveService {
  private tokenClient: any = null;
  private accessToken: string | null = null;
  private isGapiLoaded = false;
  private isGsiLoaded = false;

  public async initializeScripts(): Promise<boolean> {
    return new Promise((resolve) => {
      let checkCount = 0;
      const interval = setInterval(() => {
        checkCount++;
        if (window.gapi && window.google?.accounts?.oauth2) {
          this.isGapiLoaded = true;
          this.isGsiLoaded = true;
          clearInterval(interval);
          resolve(true);
        }
        if (checkCount > 30) {
          clearInterval(interval);
          resolve(false);
        }
      }, 200);
    });
  }

  public async initClient(): Promise<boolean> {
    const scriptsReady = await this.initializeScripts();
    if (!scriptsReady) {
      console.warn('Google API scripts not available. Operating in Demo Mode.');
      return false;
    }

    try {
      await new Promise<void>((resolve, reject) => {
        window.gapi.load('client', async () => {
          try {
            await window.gapi.client.init({
              apiKey: GOOGLE_API_KEY,
              discoveryDocs: ['https://www.googleapis.com/discovery/v1/apis/drive/v3/rest'],
            });
            resolve();
          } catch (err) {
            reject(err);
          }
        });
      });
      return true;
    } catch (err) {
      console.error('Failed to initialize GAPI client:', err);
      return false;
    }
  }

  public requestAccessToken(): Promise<string> {
    return new Promise((resolve, reject) => {
      if (!window.google?.accounts?.oauth2) {
        reject(new Error('Google GIS script not loaded'));
        return;
      }

      this.tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email',
        callback: (response: any) => {
          if (response.error) {
            reject(response);
            return;
          }
          this.accessToken = response.access_token;
          if (window.gapi?.client) {
            window.gapi.client.setToken({ access_token: response.access_token });
          }
          resolve(response.access_token);
        },
      });

      this.tokenClient.requestAccessToken({ prompt: 'consent' });
    });
  }

  public restoreSession(accessToken: string) {
    this.accessToken = accessToken;
    if (window.gapi?.client) {
      window.gapi.client.setToken({ access_token: accessToken });
    }
  }

  public async getUserProfile(accessToken: string): Promise<GoogleUser | null> {
    try {
      const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) return null;
      const data = await res.json();
      return {
        name: data.name || data.email || 'Google 使用者',
        email: data.email || '',
        picture: data.picture || '',
        accessToken,
      };
    } catch (err) {
      console.error('Error fetching Google profile:', err);
      return null;
    }
  }

  private async getOrCreateAppFolder(): Promise<string> {
    const q = encodeURIComponent(`mimeType = 'application/vnd.google-apps.folder' and name = '${DRIVE_FOLDER_NAME}' and trashed = false`);
    const res = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&spaces=drive`, {
      headers: { Authorization: `Bearer ${this.accessToken}` },
    });
    if (!res.ok) {
      throw new Error(`搜尋雲端資料夾失敗 (${res.status})`);
    }
    const data = await res.json();
    if (data.files && data.files.length > 0) {
      return data.files[0].id;
    }

    // Create folder via REST API
    const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: DRIVE_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    });
    if (!createRes.ok) {
      throw new Error(`建立雲端資料夾失敗 (${createRes.status})`);
    }
    const folderData = await createRes.json();
    return folderData.id;
  }

  private async getOrCreateDataFileId(): Promise<string | null> {
    // 1. 全域搜尋最新的 CloudNotes_Data.json (依最後修改時間降冪排列，永遠選取最新的一份)
    const q = encodeURIComponent(`name = '${DATA_FILE_NAME}' and trashed = false`);
    const res = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime%20desc&spaces=drive`, {
      headers: { Authorization: `Bearer ${this.accessToken}` },
    });
    if (!res.ok) {
      throw new Error(`搜尋雲端筆記檔失敗 (${res.status})`);
    }
    const data = await res.json();
    if (data.files && data.files.length > 0) {
      return data.files[0].id;
    }
    return null;
  }

  public async syncNotesToDrive(notes: Note[]): Promise<boolean> {
    if (!this.accessToken) {
      throw new Error('Google Drive 尚未授權');
    }

    try {
      const existingFileId = await this.getOrCreateDataFileId();

      const fileContent = JSON.stringify({
        version: '1.0.0',
        lastUpdated: new Date().toISOString(),
        notes,
      }, null, 2);

      if (existingFileId) {
        // 更新既有的雲端同步檔
        const patchRes = await fetch(`https://www.googleapis.com/upload/drive/v3/files/${existingFileId}?uploadType=media`, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${this.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: fileContent,
        });
        if (!patchRes.ok) {
          throw new Error(`更新雲端筆記失敗 (${patchRes.status})`);
        }
      } else {
        // 首次建立新檔案時才需要取得/建立資料夾
        const folderId = await this.getOrCreateAppFolder();
        const metadata = {
          name: DATA_FILE_NAME,
          mimeType: 'application/json',
          parents: [folderId],
        };

        const form = new FormData();
        form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
        form.append('file', new Blob([fileContent], { type: 'application/json' }));

        const postRes = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
          method: 'POST',
          headers: { Authorization: `Bearer ${this.accessToken}` },
          body: form,
        });
        if (!postRes.ok) {
          throw new Error(`建立雲端筆記檔失敗 (${postRes.status})`);
        }
      }

      return true;
    } catch (err) {
      console.error('Error syncing notes to Drive:', err);
      throw err;
    }
  }

  public async fetchNotesFromDrive(): Promise<Note[] | null> {
    if (!this.accessToken) {
      return null;
    }

    try {
      const fileId = await this.getOrCreateDataFileId();
      if (!fileId) {
        return null;
      }

      const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
        headers: { Authorization: `Bearer ${this.accessToken}` },
      });

      if (!res.ok) {
        throw new Error(`下載雲端筆記失敗 (${res.status})`);
      }
      const data = await res.json();
      return data.notes || null;
    } catch (err) {
      console.error('Error downloading notes from Drive:', err);
      throw err;
    }
  }
}

export const driveService = new GoogleDriveService();
