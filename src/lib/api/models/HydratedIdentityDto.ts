/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ImageVariantDto } from './ImageVariantDto';
export type HydratedIdentityDto = {
    avatarUrl?: string;
    /**
     * Resized copies of the avatar, narrowest first; use as srcset
     */
    avatarVariants?: Array<ImageVariantDto>;
    bio?: string;
    fullName?: string;
    id: string;
    username: string;
};

