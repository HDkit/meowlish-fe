/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { FileAssetDto } from './FileAssetDto';
import type { SectionContextDto } from './SectionContextDto';
export type QuestionDetailDto = {
    content: string;
    explanation: string;
    fileUrls: Array<string>;
    /**
     * fileUrls with resized copies of the images (narrowest first), same order; use variants as srcset
     */
    files?: Array<FileAssetDto>;
    id: string;
    points: number;
    sectionContext: Array<SectionContextDto>;
    type: string;
};

