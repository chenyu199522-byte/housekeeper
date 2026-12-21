export {};
declare global { interface Window {
    rewardTools: {
      aiRun(value: import('./ai').AIRequest): Promise<import('./ai').AIResult>;
      aiCancel(): Promise<void>;
      selectImages(): Promise<import('./types').EvidenceImage[]>;
      discardImages(ids: string[]): Promise<void>;
      imageExport(id: string, name: string): Promise<{canceled:boolean}>;
    };
} }
