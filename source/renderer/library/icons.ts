import { SourceType } from "../types";

const ICON_BUTTERCUP = require("../../../resources/images/buttercup-file-256.png").default;
const ICON_DROPBOX = require("../../../resources/images/dropbox-256.png").default;
const ICON_GOOGLEDRIVE = require("../../../resources/images/googledrive-256.png").default;
const ICON_WEBDAV = require("../../../resources/images/webdav-256.png").default;

const ICON_ERROR = require("../../../resources/icons/error.png").default;

export function getIconForProvider(provider: SourceType): string {
    switch (provider) {
        case SourceType.File:
            return ICON_BUTTERCUP;
        case SourceType.Dropbox:
            return ICON_DROPBOX;
        case SourceType.GoogleDrive:
            return ICON_GOOGLEDRIVE;
        case SourceType.WebDAV:
            return ICON_WEBDAV;
        default:
            return ICON_ERROR;
    }
}

/**
 * Whether a provider's logo is one colour (black on transparent), to be drawn as a
 * mask in the theme's colour rather than as an image (B-717, B-719)
 */
export function isMonochromeIcon(provider: SourceType): boolean {
    return provider === SourceType.WebDAV;
}
