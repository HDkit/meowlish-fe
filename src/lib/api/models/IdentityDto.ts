/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ImageVariantDto } from './ImageVariantDto';
export type IdentityDto = {
    avatarUrl?: string;
    /**
     * Resized copies of the avatar, narrowest first; use as srcset
     */
    avatarVariants?: Array<ImageVariantDto>;
    bio?: string;
    fullName?: string;
    id: string;
    permissions: Array<string>;
    roles: Array<string>;
    username: string;
};

