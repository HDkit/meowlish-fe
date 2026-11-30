/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { FileAssetDto } from './FileAssetDto';
import type { QuestionReviewDto } from './QuestionReviewDto';
export type SectionReviewDto = {
    directive: string;
    fileUrls: Array<string>;
    /**
     * fileUrls with resized copies of the images (narrowest first), same order; use variants as srcset
     */
    files?: Array<FileAssetDto>;
    id: string;
    name?: string;
    order: number;
    questions: Array<QuestionReviewDto>;
    sections: Array<SectionReviewDto>;
    type: string;
};

