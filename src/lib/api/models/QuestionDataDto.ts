/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { FileAssetDto } from './FileAssetDto';
import type { ChoiceDataDto } from './ChoiceDataDto';
export type QuestionDataDto = {
    choices: Array<ChoiceDataDto>;
    content: string;
    fileUrls: Array<string>;
    /**
     * fileUrls with resized copies of the images (narrowest first), same order; use variants as srcset
     */
    files?: Array<FileAssetDto>;
    id: string;
    order: number;
    type: string;
};

