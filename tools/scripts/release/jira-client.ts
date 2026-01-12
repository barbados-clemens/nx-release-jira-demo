// TODO: validate this w/ jira api to meet needs, all asssumptions were taken here
import type { JiraConfig, JiraVersion, JiraIssue } from './types';

export class JiraClient {
  private readonly baseUrl: string;
  private readonly authHeader: string;

  constructor(private config: JiraConfig) {
    // using basic auth, might need to switch to other auth system if need be
    this.baseUrl = config.baseUrl.replace(/\/$/, '');
    const credentials = Buffer.from(
      `${config.email}:${config.apiToken}`
    ).toString('base64');
    this.authHeader = `Basic ${credentials}`;
  }

  private async request<T>(
    endpoint: string,
    options: RequestInit = {}
  ): Promise<T> {
    const url = `${this.baseUrl}/rest/api/3${endpoint}`;
    const response = await fetch(url, {
      ...options,
      headers: {
        Authorization: this.authHeader,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...options.headers,
      },
    });

    if (!response.ok) {
      const errorBody = await response.text();
      throw new Error(
        `Jira API error: ${response.status} ${response.statusText}\n${errorBody}`
      );
    }

    // Handle empty responses (204 No Content)
    if (response.status === 204) {
      return {} as T;
    }

    return response.json() as Promise<T>;
  }

  async getProjectVersions(projectKey: string): Promise<JiraVersion[]> {
    return this.request<JiraVersion[]>(`/project/${projectKey}/versions`);
  }

  async findVersion(
    projectKey: string,
    versionName: string
  ): Promise<JiraVersion | null> {
    const versions = await this.getProjectVersions(projectKey);
    return versions.find((v) => v.name === versionName) ?? null;
  }

  async createVersion(
    projectKey: string,
    versionName: string,
    options: {
      description?: string;
      releaseDate?: string;
      released?: boolean;
    } = {}
  ): Promise<JiraVersion> {
    // First get the project ID
    const project = await this.request<{ id: string }>(
      `/project/${projectKey}`
    );

    return this.request<JiraVersion>('/version', {
      method: 'POST',
      body: JSON.stringify({
        name: versionName,
        projectId: parseInt(project.id, 10),
        description: options.description,
        releaseDate: options.releaseDate,
        released: options.released ?? false,
      }),
    });
  }

  async updateVersion(
    versionId: string,
    updates: {
      name?: string;
      description?: string;
      releaseDate?: string;
      released?: boolean;
    }
  ): Promise<JiraVersion> {
    return this.request<JiraVersion>(`/version/${versionId}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  }

  async getOrCreateVersion(
    projectKey: string,
    versionName: string,
    options: {
      description?: string;
      releaseDate?: string;
    } = {}
  ): Promise<{ version: JiraVersion; created: boolean }> {
    const existing = await this.findVersion(projectKey, versionName);
    if (existing) {
      return { version: existing, created: false };
    }

    const version = await this.createVersion(projectKey, versionName, options);
    return { version, created: true };
  }

  async getIssue(issueKey: string): Promise<JiraIssue> {
    return this.request<JiraIssue>(
      `/issue/${issueKey}?fields=summary,fixVersions,issuetype`
    );
  }

  async updateIssueFixVersions(
    issueKey: string,
    fixVersions: Array<{ id?: string; name?: string }>
  ): Promise<void> {
    await this.request(`/issue/${issueKey}`, {
      method: 'PUT',
      body: JSON.stringify({
        update: {
          fixVersions: fixVersions.map((v) => ({ add: v })),
        },
      }),
    });
  }

  async addFixVersionToIssue(
    issueKey: string,
    versionId: string
  ): Promise<void> {
    await this.request(`/issue/${issueKey}`, {
      method: 'PUT',
      body: JSON.stringify({
        update: {
          fixVersions: [{ add: { id: versionId } }],
        },
      }),
    });
  }

  /**
   * Search for issues using JQL
   */
  async searchIssues(
    jql: string,
    options: { maxResults?: number; startAt?: number } = {}
  ): Promise<{ issues: JiraIssue[]; total: number }> {
    const params = new URLSearchParams({
      jql,
      maxResults: String(options.maxResults ?? 50),
      startAt: String(options.startAt ?? 0),
      fields: 'summary,fixVersions,issuetype',
    });

    return this.request<{ issues: JiraIssue[]; total: number }>(
      `/search?${params.toString()}`
    );
  }

  /**
   * Mark a version as released with the current date,
   */
  async releaseVersion(versionId: string): Promise<JiraVersion> {
    const today = new Date().toISOString().split('T')[0];
    return this.updateVersion(versionId, {
      released: true,
      releaseDate: today,
    });
  }
}

/**
 * Extract Jira issue keys from a string (matches patterns like PROJ-123)
 */
export function extractJiraKeys(text: string): string[] {
  const pattern = /\b([A-Z][A-Z0-9]+-\d+)\b/g;
  const matches = text.match(pattern) ?? [];
  return Array.from(new Set(matches)); // Remove duplicates
}

/**
 * Group issue keys by their project prefix
 */
export function groupKeysByProject(keys: string[]): Record<string, string[]> {
  const groups: Record<string, string[]> = {};

  for (const key of keys) {
    const [project] = key.split('-');
    if (!groups[project]) {
      groups[project] = [];
    }
    groups[project].push(key);
  }

  return groups;
}
