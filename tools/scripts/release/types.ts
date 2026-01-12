export interface JiraConfig {
  /** Jira Cloud base URL (e.g., https://yourcompany.atlassian.net) */
  baseUrl: string;
  /** API token for authentication */
  apiToken: string;
  /** Email associated with the API token */
  email: string;
}

export interface JiraVersion {
  id: string;
  name: string;
  description?: string;
  projectId: number;
  released: boolean;
  releaseDate?: string;
  archived: boolean;
}

export interface JiraIssue {
  id: string;
  key: string;
  fields: {
    summary: string;
    fixVersions: JiraVersion[];
    issuetype: {
      name: string;
    };
  };
}
