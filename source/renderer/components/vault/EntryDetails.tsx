import React, { Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import styled from "styled-components";
import cx from "classnames";
import TextArea from "react-textarea-autosize";
import { useDropzone } from "react-dropzone";
import {
    Button,
    ButtonGroup,
    Card,
    Classes,
    ContextMenu,
    ControlGroup,
    Dialog,
    Drawer,
    EditableText,
    HTMLSelect,
    Icon,
    IconName,
    InputGroup,
    Intent,
    MaybeElement,
    Menu,
    MenuDivider,
    MenuItem,
    NonIdealState,
    Popover,
    Position,
    Text
} from "@blueprintjs/core";
import { AttachmentDetails, Entry, EntryChangeType, EntryFacade, EntryPropertyValueType, EntryType } from "buttercup";
import { FormattedInput, FormattedText } from "@buttercup/react-formatted-input";
import formatBytes from "xbytes";
import { useCurrentEntry, useGroups } from "./hooks/vault";
import { PaneContainer, PaneContent, PaneHeader, PaneFooter } from "./Pane";
import { VaultContext } from "./VaultContext";
import { ConfirmButton } from "./ConfirmButton";
import CreditCard from "./CreditCard";
import { copyText } from "../../actions/clipboard";
import { notifyCopied } from "../../services/notifications";
import { OTPDigits } from "../OTPDigits";
import { t } from "../../../shared/i18n/trans";
import { getThemeProp } from "./utils/theme";
import { ErrorBoundary } from "../ErrorBoundary";
import { PasswordGenerator } from "../standalone/PasswordGenerator";
import { ScanOTPButton } from "./ScanOTPButton";
import { getDuplicateFieldIDs } from "./utils/entries";

interface AttachmentItem extends AttachmentDetails {
    sizeEncFriendly: string;
    sizeOrigFriendly: string;
    icon: IconName | MaybeElement;
}

const ENTRY_ATTACHMENT_ATTRIB_PREFIX = Entry.Attributes.AttachmentPrefix;
const FIELD_TYPE_OPTIONS: Array<{
    i18nKey: string;
    icon: IconName | MaybeElement;
    type: EntryPropertyValueType;
}> = [
    {   type: EntryPropertyValueType.Text, 
        i18nKey: "vault-ui.custom-fields.field-type.text", 
        icon: "italic" },
    {
        type: EntryPropertyValueType.Note,
        i18nKey: "vault-ui.custom-fields.field-type.note",
        icon: "align-left"
    },
    {
        type: EntryPropertyValueType.Password,
        i18nKey: "vault-ui.custom-fields.field-type.password",
        icon: "key"
    },
    {   type: EntryPropertyValueType.OTP,
        i18nKey: "vault-ui.custom-fields.field-type.otp", 
        icon: "time" }
];

// Core 8.2.0's EntryPropertyValueType.SecretNote (B-734): a hidden multi-line
// value, eg. an SSH key's private key. Written as its string so this builds on
// core 8.1.0 too (B-846)
const SECRET_NOTE_TYPE = "secret_note";

function isSecretNote(field): boolean {
    return field.valueType === SECRET_NOTE_TYPE;
}

function isHiddenValue(field): boolean {
    return field.valueType === EntryPropertyValueType.Password || isSecretNote(field);
}

function isMultiLineValue(field): boolean {
    return field.valueType === EntryPropertyValueType.Note || isSecretNote(field);
}

function iconName(mimeType) {
    if (/^image\//.test(mimeType)) {
        return "media";
    }
    return "document";
}

function mimeTypePreviewable(mimeType) {
    if (/^image\//.test(mimeType)) {
        return true;
    }
    return false;
}

function title(entry, untitledText) {
    const titleField = entry.fields.find(
        item => item.propertyType === "property" && item.property === "title"
    );
    return titleField ? titleField.value : <i>{untitledText}</i>;
}

const ActionBar = styled.div`
    display: flex;
    justify-content: space-between;
    flex: 1;

    > div button {
        margin-right: 10px;
    }
`;

const SaveDisabledReason = styled.span`
    font-size: 12px;
`;
const AttachmentDropInstruction = styled.div`
    padding: 20px;
    width: 100%;
    border: 2px dashed ${p => getThemeProp(p, "attachment.dropBorder")};
    border-radius: 6px;
    background-color: ${p => getThemeProp(p, "attachment.dropBackground")};
    font-style: italic;
    text-align: center;
    color: ${p => getThemeProp(p, "attachment.dropText")};
`;
const AttachmentDropZone = styled.div<{ visible?: boolean; }>`
    width: 100%;
    height: 100%;
    position: absolute;
    z-index: 2;
    background-color: rgba(255, 255, 255, 0.85);
    display: ${props => (props.visible ? "flex" : "none")};
    flex-direction: column;
    justify-content: center;
    align-items: center;

    > span {
        font-size: 16px;
        font-weight: bold;
        margin-top: 10px;
    }
`;
const AttachmentInfoContainer = styled.div`
    width: 100%;
    padding: 10px;
    box-sizing: border-box;
`;
const AttachmentItem = styled(Card)`
    margin: 4px !important;
    padding: 4px !important;
    width: 104px;
    height: 110px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    align-items: center;
    cursor: pointer;
    &:hover {
        background-color: rgba(0, 0, 0, 0.04);
    }
`;
const AttachmentItemSize = styled.div`
    width: 100%;
    overflow: hidden;
    text-align: center;
    font-size: 10px;
    user-select: none;
    color: #888;
`;
const AttachmentItemTitle = styled.div`
    width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: center;
    font-size: 11px;
    user-select: none;
`;
const AttachmentPreviewContainer = styled.div`
    width: 100%;
    height: 300px;
    overflow: hidden;
    background: black;
    display: flex;
    flex-direction: row;
    justify-content: center;
    align-items: center;
`;
const AttachmentPreviewImage = styled.img`
    max-height: 100%;
    max-width: 100%;
`;
const AttachmentsContainer = styled.div`
    display: flex;
    flex-direction: row;
    justify-content: flex-start;
    align-items: center;
    flex-wrap: wrap;
    margin-top: 20px;
`;
const ValueWithNewLines = styled.span`
    white-space: pre-wrap;
`;
// Notes longer than this many lines show collapsed, with "Show more" (B-458)
const NOTE_COLLAPSED_LINES = 10;
const NoteContainer = styled.div`
    flex: 1;
    min-width: 0;
`;
const NoteText = styled(ValueWithNewLines)<{ $collapsed: boolean; }>`
    display: block;
    overflow-wrap: anywhere;
    ${p => (p.$collapsed ? `max-height: ${NOTE_COLLAPSED_LINES}lh; overflow: hidden;` : "")}
`;
const FormContainer = styled.div<{ primary?: boolean; }>`
    background-color: ${p =>
        p.primary ? getThemeProp(p, "entry.primaryContainer") : "transparent"};
    border-radius: 5px;
    padding: 1rem;
    margin-bottom: 1rem;
    // Field rows lay themselves out by this width (see FieldRowContainer)
    container-type: inline-size;
`;
const CustomFieldsHeading = styled.h5`
    color: ${p => getThemeProp(p, "entry.separatorTextColor")};
    display: flex;
    align-items: center;
    justify-content: center;
    white-space: nowrap;
    margin-bottom: 0;

    &:before,
    &:after {
        display: flex;
        content: "";
        height: 1px;
        background-color: ${p => getThemeProp(p, "entry.separatorBorder")};
        width: 100%;
    }

    span {
        padding: 0 0.5rem;
    }
`;
const FieldRowLabel = styled.div`
    display: flex;
    justify-content: flex-end;
    align-items: center;
    color: ${p => getThemeProp(p, "entry.separatorTextColor")};
    width: 100px;
    flex-shrink: 0;
    margin-right: 1rem;
    text-align: right;
    overflow-wrap: anywhere;
`;
const FieldRowContainer = styled.div`
    display: flex;
    margin-bottom: 0.5rem;
    padding: 0.5rem 0;

    // In a narrow pane the label goes above the value: beside it, the value
    // was left a few letters wide and split letter by letter (#1329)
    @container (max-width: 320px) {
        flex-direction: column;
        align-items: stretch;
        margin-bottom: 0.25rem;

        ${FieldRowLabel} {
            justify-content: flex-start;
            width: auto;
            margin: 0 0 0.25rem;
            text-align: left;
        }
    }
`;
const FieldRowChildren = styled.div`
    display: flex;
    justify-content: flex-start;
    align-items: center;
    width: 100%;
    flex: 1;
    min-width: 0;

    ${`.${Classes.CONTROL_GROUP}`} {
        flex: 1;
    }
`;
// Under the field's row, not inside it, so the label stays level with the input.
// Starts where the input does: the label's width plus its margin
const FieldHelp = styled.div`
    margin: -0.75rem 0 1rem calc(100px + 1rem);
    font-size: 12px;

    @container (max-width: 320px) {
        margin: -0.5rem 0 0.75rem;
    }
`;

const FieldTextToolbar = styled(ButtonGroup)`
    flex-shrink: 0;
    margin-left: 0.5rem;
    transition: opacity 0.15s;
`;
// Field buttons are always visible (muted), so they can be found without
// hovering and work on touchscreens (upstream buttercup/ui#52); hovering or
// focusing the field brings them to full strength
const FieldTextWrapper = styled.div<{ disabled?: boolean; }>`
    border: 1px dashed transparent;
    border-radius: 2px;
    width: 100%;
    display: inline-flex;
    justify-content: space-between;
    align-items: center;
    padding: 2px;
    min-width: 0;
    pointer-events: ${p => (p.disabled ? "none" : "all")};

    // The value takes the space the buttons leave and wraps between words,
    // breaking a word only when it doesn't fit on a line by itself. It used to
    // break anywhere, so values were split letter by letter (#1329)
    > :first-child {
        flex: 1;
        min-width: 0;
        overflow-wrap: anywhere;
    }

    ${FieldTextToolbar} {
        opacity: ${p => (p.disabled ? 0 : 0.45)};
    }

    &:hover,
    &:focus-within {
        border-color: ${p =>
            p.disabled ? "transparent" : getThemeProp(p, "entry.fieldHoverBorder")};

        ${FieldTextToolbar} {
            opacity: ${p => (p.disabled ? 0 : 1)};
        }
    }
`;
const HistoryTable = styled.table`
    width: 100%;
`;
const HistoryScrollContainer = styled.div`
    width: 100%;
    max-height: 300px;
    overflow-x: hidden;
    overflow-y: scroll;
`;
const NoWrapText = styled.span`
    white-space: nowrap;
`;

const Attachments = ({
    attachmentPreviews = {},
    entryFacade,
    onDeleteAttachment = () => {},
    onDownloadAttachment = () => {},
    onPreviewAttachment = () => {},
    readOnly = false
}: {
    attachmentPreviews?: Record<string, string>;
    entryFacade: EntryFacade;
    onDeleteAttachment?: (attachment: AttachmentItem) => void;
    onDownloadAttachment?: (attachment: AttachmentItem) => void;
    onPreviewAttachment?: (attachment: AttachmentItem) => void;
    readOnly?: boolean;
}) => {
    const [deletingAttachment, setDeletingAttachment] = useState<AttachmentItem | null>(null);
    const [previewingAttachment, setPreviewingAttachment] = useState<AttachmentItem | null>(null);
    const onAttachmentItemClick = useCallback((evt, attachment: AttachmentItem) => {
        evt.stopPropagation();
        setPreviewingAttachment(attachment);
    }, []);
    const attachments = entryFacade.fields.reduce((output: Array<AttachmentItem>, field) => {
        if (
            field.propertyType !== "attribute" ||
            field.property.indexOf(ENTRY_ATTACHMENT_ATTRIB_PREFIX) !== 0
        ) {
            return output;
        }
        const attachment = JSON.parse(field.value) as AttachmentDetails;
        return [
            ...output,
            {
                ...attachment,
                sizeEncFriendly: formatBytes(attachment.sizeEncrypted, { iec: true }),
                sizeOrigFriendly: formatBytes(attachment.sizeOriginal, { iec: true }),
                icon: iconName(attachment.type)
            } satisfies AttachmentItem
        ];
    }, []);
    return (
        <AttachmentsContainer>
            {attachments.length === 0 && (
                <AttachmentDropInstruction>
                    {t("vault-ui.attachments.drop-instruction")}
                </AttachmentDropInstruction>
            )}
            {attachments.map(attachment => (
                <AttachmentItem
                    key={attachment.id}
                    title={attachment.name}
                    onClick={evt => {
                        onPreviewAttachment(attachment);
                        onAttachmentItemClick(evt, attachment);
                    }}
                >
                    <Icon icon={attachment.icon} iconSize={56} color="rgba(0,0,0,0.6)" />
                    <AttachmentItemSize>{attachment.sizeEncFriendly}</AttachmentItemSize>
                    <AttachmentItemTitle>{attachment.name}</AttachmentItemTitle>
                </AttachmentItem>
            ))}
            <Drawer
                icon={(previewingAttachment && previewingAttachment.icon) || undefined}
                isOpen={!!previewingAttachment}
                onClose={() => setPreviewingAttachment(null)}
                position={Position.RIGHT}
                size="45%"
                title={(previewingAttachment && previewingAttachment.name) || ""}
            >
                {previewingAttachment && (
                    <Fragment>
                        <AttachmentInfoContainer className={Classes.DRAWER_BODY}>
                            {mimeTypePreviewable(previewingAttachment.type) && (
                                <Fragment>
                                    <AttachmentPreviewContainer
                                        className={
                                            attachmentPreviews[previewingAttachment.id]
                                                ? ""
                                                : Classes.SKELETON
                                        }
                                    >
                                        {attachmentPreviews[previewingAttachment.id] && /^image\//.test(previewingAttachment.type) && (
                                            <AttachmentPreviewImage
                                                src={`data:${previewingAttachment.type};base64,${
                                                    attachmentPreviews[previewingAttachment.id]
                                                }`}
                                            />
                                        )}
                                    </AttachmentPreviewContainer>
                                    <br />
                                </Fragment>
                            )}
                            <table
                                className={cx(
                                    Classes.HTML_TABLE,
                                    Classes.HTML_TABLE_STRIPED,
                                    Classes.SMALL
                                )}
                            >
                                <tbody>
                                    <tr>
                                        <td>
                                            <strong>{t("vault-ui.entry.attachment-info.id")}</strong>
                                        </td>
                                        <td>
                                            <code>{previewingAttachment.id}</code>
                                        </td>
                                    </tr>
                                    <tr>
                                        <td>
                                            <strong>{t("vault-ui.entry.attachment-info.filename")}</strong>
                                        </td>
                                        <td>
                                            <code>{previewingAttachment.name}</code>
                                        </td>
                                    </tr>
                                    <tr>
                                        <td>
                                            <strong>{t("vault-ui.entry.attachment-info.type")}</strong>
                                        </td>
                                        <td>{previewingAttachment.type}</td>
                                    </tr>
                                    <tr>
                                        <td>
                                            <strong>{t("vault-ui.entry.attachment-info.size")}</strong>
                                        </td>
                                        <td>{previewingAttachment.sizeOrigFriendly}</td>
                                    </tr>
                                    <tr>
                                        <td>
                                            <strong>{t("vault-ui.entry.attachment-info.stored")}</strong>
                                        </td>
                                        <td>{previewingAttachment.sizeEncFriendly}</td>
                                    </tr>
                                    <tr>
                                        <td>
                                            <strong>{t("vault-ui.entry.attachment-info.added")}</strong>
                                        </td>
                                        <td>{previewingAttachment.created}</td>
                                    </tr>
                                </tbody>
                            </table>
                        </AttachmentInfoContainer>
                        <div className={Classes.DRAWER_FOOTER}>
                            <Button
                                intent={Intent.PRIMARY}
                                onClick={() => onDownloadAttachment(previewingAttachment)}
                                title={t("vault-ui.attachments.download-title")}
                            >
                                {t("vault-ui.attachments.download")}
                            </Button>
                            &nbsp;
                            <Button
                                intent={Intent.DANGER}
                                onClick={() => setDeletingAttachment(previewingAttachment)}
                                title={t("vault-ui.attachments.delete-title")}
                                disabled={readOnly}
                            >
                                {t("vault-ui.attachments.delete")}
                            </Button>
                        </div>
                    </Fragment>
                )}
            </Drawer>
            <Dialog isOpen={!!deletingAttachment} onClose={() => setDeletingAttachment(null)}>
                {deletingAttachment && (
                    <Fragment>
                        <div className={Classes.DIALOG_HEADER}>
                            {t("vault-ui.attachments.confirm.delete-prompt-title", {
                                title: deletingAttachment?.name
                            })}
                        </div>
                        <div className={Classes.DIALOG_BODY}>
                            {t("vault-ui.attachments.confirm.delete-prompt")
                                .split("vault-ui.\n")
                                .map(line => (
                                    <p>{line}</p>
                                ))}
                        </div>
                        <div className={Classes.DIALOG_FOOTER}>
                            <div className={Classes.DIALOG_FOOTER_ACTIONS}>
                                <Button
                                    intent={Intent.DANGER}
                                    onClick={() => {
                                        const attachmentItem = deletingAttachment;
                                        setDeletingAttachment(null);
                                        setPreviewingAttachment(null);
                                        attachmentItem && onDeleteAttachment(attachmentItem);
                                    }}
                                    title={t("vault-ui.attachments.confirm.delete-title")}
                                    disabled={readOnly}
                                >
                                    {t("vault-ui.attachments.confirm.delete")}
                                </Button>
                                <Button
                                    onClick={() => setDeletingAttachment(null)}
                                    title={t("vault-ui.attachments.confirm.cancel-title")}
                                >
                                    {t("vault-ui.attachments.confirm.cancel")}
                                </Button>
                            </div>
                        </div>
                    </Fragment>
                )}
            </Dialog>
        </AttachmentsContainer>
    );
};

function copiedFieldMessage(field): string {
    if (field.valueType === EntryPropertyValueType.OTP) return t("notification.copied-otp");
    if (field.property === "password" || field.valueType === EntryPropertyValueType.Password) {
        return t("notification.copied-password");
    }
    if (field.property === "username") return t("notification.copied-username");
    const label = field.title || field.property;
    return label ? t("notification.copied-field", { field: label }) : t("notification.copied");
}

const NoteValue = ({ value, monospace = false }: { value: string; monospace?: boolean }) => {
    const textRef = useRef<HTMLSpanElement>(null);
    const [expanded, setExpanded] = useState(false);
    const [overflowing, setOverflowing] = useState(false);
    // Another entry (or a saved edit) starts collapsed again
    useEffect(() => setExpanded(false), [value]);
    // Only offer "Show more" when the collapsed note actually hides something
    useLayoutEffect(() => {
        const el = textRef.current;
        if (!el || expanded) return;
        const measure = () => setOverflowing(el.scrollHeight > el.clientHeight + 1);
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, [value, expanded]);
    return (
        <NoteContainer>
            <NoteText
                ref={textRef}
                as={monospace ? "code" : undefined}
                $collapsed={!expanded}
                data-testid="note-value"
            >
                {value}
            </NoteText>
            {(overflowing || expanded) && (
                <Button
                    minimal
                    small
                    icon={expanded ? "chevron-up" : "chevron-down"}
                    text={
                        expanded
                            ? t("vault-ui.entry.note.show-less")
                            : t("vault-ui.entry.note.show-more")
                    }
                    onClick={() => setExpanded(!expanded)}
                />
            )}
        </NoteContainer>
    );
};

const FieldText = ({ entryFacade, field }) => {
    const { onUserCopy } = useContext(VaultContext);
    const [visible, toggleVisibility] = useState(false);
    const [historyDialogVisible, setHistoryDialogVisible] = useState(false);
    const otpRef = useRef(field.value);
    const { onFieldUpdateInPlace } = useCurrentEntry();
    const copyField = () => {
        copyText(otpRef.current);
        notifyCopied(copiedFieldMessage(field));
        if (onUserCopy) onUserCopy(otpRef.current);
    };
    // Right-click a field to copy it, like its clipboard button does (#773)
    const showFieldMenu = (event: React.MouseEvent) => {
        if (!field.value) return;
        event.preventDefault();
        ContextMenu.show(
            <Menu>
                <MenuItem icon="clipboard" onClick={copyField} text={t("vault-ui.entry.copy-field")} />
            </Menu>,
            { left: event.clientX, top: event.clientY }
        );
    };
    const Element = field.valueType === EntryPropertyValueType.Password ? "code" : "span";
    const { _changes: history = [] } = entryFacade;
    const historyItems = useMemo(() => {
        const items = history.filter(
            item => item.property === field.property && item.type !== EntryChangeType.Deleted
        );
        return items;
    }, [history]);
    return (
        <FieldTextWrapper role="content" disabled={!field.value} onContextMenu={showFieldMenu}>
            {field.valueType === EntryPropertyValueType.OTP && (
                <OTPDigits otpURI={field.value} otpRef={value => (otpRef.current = value)} />
            ) || (!field.value && (
                <Text className={Classes.TEXT_MUTED}>{t("vault-ui.entry.not-set")}</Text>
            )) || (isSecretNote(field) && (
                // Hidden like a password; shown with its line breaks kept (B-846)
                visible ? (
                    <NoteValue value={field.value} monospace />
                ) : (
                    <code>
                        <NoWrapText>●●●●●●●●</NoWrapText>
                    </code>
                )
            )) || (field.valueType === EntryPropertyValueType.Note && (
                <NoteValue value={field.value} />
            )) || (field.formatting && field.formatting.options && (
                <Fragment>
                    {typeof field.formatting.options === "object"
                        ? field.formatting.options[field.value] || field.value
                        : field.value}
                </Fragment>
            )) || (
                <Element>
                    {field.valueType === EntryPropertyValueType.Password && !visible && (
                        <NoWrapText>●●●●●●●●</NoWrapText>
                    ) || (
                        <FormattedText
                            format={
                                field.formatting && field.formatting.format
                                    ? field.formatting.format
                                    : undefined
                            }
                            value={field.value || ""}
                        />
                    )}
                </Element>
            )}
            <FieldTextToolbar>
                {isHiddenValue(field) && (
                    <Button
                        text={
                            visible
                                ? t("vault-ui.entry.field-controls.password.hide")
                                : t("vault-ui.entry.field-controls.password.reveal")
                        }
                        small
                        onClick={() => toggleVisibility(!visible)}
                    />
                )}
                <Button
                    icon="clipboard"
                    small
                    onClick={copyField}
                />
                <Button
                    icon="history"
                    small
                    disabled={historyItems.length <= 0}
                    onClick={() => setHistoryDialogVisible(true)}
                    title={
                        historyItems.length > 0
                            ? t("vault-ui.entry.field-history.button-title")
                            : t("vault-ui.entry.field-history.no-previous")
                    }
                />
            </FieldTextToolbar>
            <Dialog
                icon="history"
                onClose={() => setHistoryDialogVisible(false)}
                title={t("vault-ui.entry.field-history.title")}
                isOpen={historyDialogVisible}
            >
                <div className={Classes.DIALOG_BODY}>
                    <HistoryScrollContainer>
                        <HistoryTable
                            className={cx(Classes.HTML_TABLE, Classes.HTML_TABLE_CONDENSED)}
                        >
                            <thead>
                                <tr>
                                    <th>{t("vault-ui.entry.field-history.previous-value")}</th>
                                    <th>{t("vault-ui.entry.field-history.set")}</th>
                                    <th></th>
                                </tr>
                            </thead>
                            <tbody>
                                {historyItems.map((change, idx) => (
                                    <tr key={`history-${idx}`}>
                                        <td>
                                            <code>{change.value}</code>
                                        </td>
                                        <td>
                                            {change.ts ? (
                                                <Fragment>
                                                    {new Date(change.ts).toLocaleTimeString()}{" "}
                                                    {new Date(change.ts).toLocaleDateString(undefined, {
                                                        year: "numeric",
                                                        month: "numeric",
                                                        day: "numeric"
                                                    })}
                                                </Fragment>
                                            ) : (
                                                // Format A vaults don't record when a value was set (#1145)
                                                <Text className={Classes.TEXT_MUTED}>
                                                    {t("vault-ui.entry.field-history.not-recorded")}
                                                </Text>
                                            )}
                                        </td>
                                        <td>
                                            <ButtonGroup>
                                                <Button
                                                    icon="clipboard"
                                                    onClick={() => {
                                                        copyText(change.value);
                                                        notifyCopied();
                                                    }}
                                                />
                                                <Button
                                                    icon="redo"
                                                    onClick={() => {
                                                        setHistoryDialogVisible(false);
                                                        onFieldUpdateInPlace(
                                                            entryFacade.id,
                                                            field,
                                                            change.value
                                                        );
                                                    }}
                                                />
                                            </ButtonGroup>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </HistoryTable>
                    </HistoryScrollContainer>
                </div>
                <div className={Classes.DIALOG_FOOTER}>
                    <div className={Classes.DIALOG_FOOTER_ACTIONS}>
                        <Button
                            intent={Intent.PRIMARY}
                            onClick={() => setHistoryDialogVisible(false)}
                        >
                            {t("vault-ui.entry.field-history.close")}
                        </Button>
                    </div>
                </div>
            </Dialog>
        </FieldTextWrapper>
    );
};

const FieldRow = ({
    field,
    duplicate = false,
    editing,
    entryFacade,
    onFieldNameUpdate,
    onFieldUpdate,
    onFieldSetValueType,
    onRemoveField
}) => {
    const [passwordMgrVisible, setPasswordMgrVisible] = useState(false);
    // A field added without a name opens its name for typing (#1394). Captured
    // once: the name stops being empty with the first key typed
    const [editNameOnMount] = useState(() => editing && field.removeable && !field.property);
    const label =
        editing && field.removeable ? (
            <span
                title={
                    duplicate
                        ? t("vault-ui.entry.duplicate-field-name")
                        : !field.property
                        ? t("vault-ui.entry.save-disabled-title.untitled")
                        : undefined
                }
            >
                <EditableText
                    intent={duplicate ? Intent.DANGER : !field.property ? Intent.WARNING : Intent.NONE}
                    disabled={false}
                    isEditing={editNameOnMount || undefined}
                    placeholder={t("vault-ui.entry.click-to-edit")}
                    value={field.property}
                    onChange={value => {
                        onFieldNameUpdate(field, value);
                    }}
                />
            </span>
        ) : (
            field.title || field.property
        );
    // An address without a scheme only matches https pages (core 8.2.0, C-114)
    const urlHelpID = editing && field.property === "url" ? `url-help-${field.id}` : undefined;
    const renderMenu = (
        <Menu>
            {/*
        The following is in the parent level due to:
          - https://github.com/palantir/blueprint/issues/2796
          - https://github.com/palantir/blueprint/issues/3010#issuecomment-443031120
      */}
            {FIELD_TYPE_OPTIONS.map(fieldTypeOption => (
                <MenuItem
                    key={fieldTypeOption.type}
                    text={`${t("vault-ui.custom-fields.change-type")} ${t(fieldTypeOption.i18nKey)}`}
                    icon={fieldTypeOption.icon}
                    labelElement={
                        field.valueType === fieldTypeOption.type ? <Icon icon="small-tick" /> : undefined
                    }
                    onClick={() => {
                        onFieldSetValueType(field, fieldTypeOption.type);
                    }}
                />
            ))}
            <MenuDivider />
            <MenuItem
                text={t("vault-ui.custom-fields.delete-field")}
                icon="trash"
                onClick={() => onRemoveField(field)}
            />
        </Menu>
    );
    return (
        <Fragment>
        <FieldRowContainer>
            {!(field.valueType === EntryPropertyValueType.Note && !field.removeable) && (
                <FieldRowLabel>{label}</FieldRowLabel>
            )}
            <FieldRowChildren>
                {editing && (
                    <ControlGroup>
                        {isMultiLineValue(field) && (
                            <TextArea
                                className={cx(Classes.INPUT, Classes.FILL)}
                                maxRows={NOTE_COLLAPSED_LINES}
                                value={field.value}
                                onChange={val => onFieldUpdate(field, val.target.value)}
                            />
                        ) || (field.formatting && field.formatting.options && (
                            <HTMLSelect
                                fill
                                defaultValue={
                                    field.value ? undefined : field.formatting.defaultOption
                                }
                                value={field.value || undefined}
                                onChange={event => onFieldUpdate(field, event.target.value)}
                            >
                                {typeof field.formatting.options === "object" && (
                                    <Fragment>
                                        {Object.keys(field.formatting.options).map(optionValue => (
                                            <option key={optionValue} value={optionValue}>
                                                {field.formatting.options[optionValue]}
                                            </option>
                                        ))}
                                    </Fragment>
                                ) || (
                                    <Fragment>
                                        {field.formatting.options.map(optionValue => (
                                            <option key={optionValue} value={optionValue}>
                                                {optionValue}
                                            </option>
                                        ))}
                                    </Fragment>
                                )}
                            </HTMLSelect>
                        )) || (
                            <FormattedInput
                                minimal
                                className={Classes.FILL}
                                element={InputGroup}
                                aria-describedby={urlHelpID}
                                value={field.value}
                                onChange={(formattedValue, raw) =>
                                    onFieldUpdate(field, raw)
                                }
                                placeholder={
                                    field.formatting && field.formatting.placeholder
                                        ? field.formatting.placeholder
                                        : field.title
                                }
                                format={
                                    field.formatting && field.formatting.format
                                        ? field.formatting.format
                                        : undefined
                                }
                            />
                        )}
                        {field.valueType === EntryPropertyValueType.OTP && (
                            <ScanOTPButton onScan={otpURI => onFieldUpdate(field, otpURI)} />
                        )}
                        {field.valueType === "password" && (
                            <Fragment>
                                <PasswordGenerator
                                    isOpen={passwordMgrVisible}
                                    onClose={() => setPasswordMgrVisible(false)}
                                    onGenerate={newPass => {
                                        onFieldUpdate(field, newPass);
                                        setPasswordMgrVisible(false);
                                    }}
                                >
                                    <span>{/* hack to fix resize-sensor UI breakage */}</span>
                                </PasswordGenerator>
                                <Button
                                    icon="key"
                                    onClick={() => setPasswordMgrVisible(!passwordMgrVisible)}
                                />
                            </Fragment>
                        )}
                        {field.removeable && (
                            <Popover
                                content={renderMenu}
                                boundary="viewport"
                                captureDismiss={false}
                            >
                                <Button icon="cog" />
                            </Popover>
                        )}
                    </ControlGroup>
                ) || (
                    <Fragment>
                        {field.property === "url" ? (
                            <a
                                onClick={e => {
                                    // Entry URLs are often saved without a scheme ("github.com"),
                                    // which would resolve against the app's own file:// page.
                                    const url = /^[a-z][a-z0-9+.-]*:/i.test(field.value) ? field.value : `https://${field.value}`;
                                    (e.ctrlKey || e.metaKey) && window.open(url, "_blank");
                                }}
                                target="_blank"
                                title={t("vault-ui.entry.open-url-title")}
                            >
                                <FieldText field={field} entryFacade={entryFacade} />
                            </a>
                        ) : (
                            <FieldText field={field} entryFacade={entryFacade} />
                        )}
                    </Fragment>
                )}
            </FieldRowChildren>
        </FieldRowContainer>
        {urlHelpID && (
            <FieldHelp id={urlHelpID} className={Classes.TEXT_MUTED}>
                {t("vault-ui.entry.url-help")}
            </FieldHelp>
        )}
        </Fragment>
    );
};

const EntryDetailsContent = () => {
    const {
        attachments: supportsAttachments,
        attachmentPreviews,
        onDeleteAttachment,
        onDownloadAttachment,
        onPreviewAttachment,
        readOnly
    } = useContext(VaultContext);
    const {
        entry,
        editing: isEditing,
        onAddField,
        onCancelEdit,
        onEdit,
        onFieldNameUpdate,
        onFieldUpdate,
        onFieldSetValueType,
        onRemoveField,
        onSaveEdit
    } = useCurrentEntry();
    const { onMoveEntryToTrash, trashID } = useGroups();

    const editing = isEditing && !readOnly;

    // Focus the first field (Title) when starting to edit a brand-new entry, so
    // the user can type straight away instead of hunting for the input.
    const primaryFormRef = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        if (!editing || !entry?.isNew) return;
        const timer = setTimeout(() => {
            primaryFormRef.current?.querySelector<HTMLInputElement>("input")?.focus();
        }, 60);
        return () => clearTimeout(timer);
    }, [editing, entry?.isNew, entry?.id]);

    const editableFields = useMemo(() => {
        if (!entry) return [];
        return editing
            ? entry.fields.filter(item => item.propertyType === "property")
            : entry.fields.filter(
                item => item.propertyType === "property" && item.property !== "title"
            );
    }, [editing, entry]);
    const mainFields = useMemo(() => editableFields.filter(field => !field.removeable), [editableFields]);
    const removeableFields = useMemo(() => editableFields.filter(field => field.removeable), [editableFields]);
    const hasUntitledFields = useMemo(() => removeableFields.some(field => !field.property), [removeableFields]);
    const duplicateFieldIDs = useMemo(() => getDuplicateFieldIDs(editing ? entry?.fields : []), [editing, entry]);
    // Shown next to the buttons too: a disabled button's tooltip often doesn't show (#1394)
    const saveDisabledReason = hasUntitledFields
        ? t("vault-ui.entry.save-disabled-title.untitled")
        : duplicateFieldIDs.size > 0
        ? t("vault-ui.entry.save-disabled-title.duplicate")
        : null;

    return (
        <>
            <PaneHeader
                title={editing ? t("vault-ui.entry.edit-document") : title(entry, t("vault-ui.entry.untitled"))}
            />
            <PaneContent>
                {entry?.type === EntryType.CreditCard && (
                    <CreditCard entry={entry} />
                )}
                <FormContainer primary ref={primaryFormRef}>
                    {mainFields.map(field => (
                        <FieldRow
                            key={field.id}
                            entryFacade={entry}
                            field={field}
                            onFieldNameUpdate={onFieldNameUpdate}
                            onFieldUpdate={onFieldUpdate}
                            onRemoveField={onRemoveField}
                            onFieldSetValueType={onFieldSetValueType}
                            editing={editing}
                        />
                    ))}
                </FormContainer>
                {editing || removeableFields.length > 0 && (
                    <CustomFieldsHeading>
                        <span>{t("vault-ui.entry.custom-fields")}</span>
                    </CustomFieldsHeading>
                )}
                {removeableFields.length > 0 && (
                    <FormContainer>
                        {removeableFields.map(field => (
                            <FieldRow
                                key={field.id}
                                duplicate={duplicateFieldIDs.has(field.id)}
                                entryFacade={entry}
                                field={field}
                                onFieldNameUpdate={onFieldNameUpdate}
                                onFieldUpdate={onFieldUpdate}
                                onFieldSetValueType={onFieldSetValueType}
                                onRemoveField={onRemoveField}
                                editing={editing}
                            />
                        ))}
                    </FormContainer>
                )}
                {editing && (
                    <Button
                        onClick={onAddField}
                        text={t("vault-ui.entry.add-custom-field-btn")}
                        icon="small-plus"
                    />
                )}
                {!editing && supportsAttachments && (
                    <Fragment>
                        <CustomFieldsHeading>
                            <span>{t("vault-ui.entry.attachments")}</span>
                        </CustomFieldsHeading>
                        {entry && (
                            <Attachments
                                attachmentPreviews={attachmentPreviews}
                                entryFacade={entry}
                                onDeleteAttachment={attachment =>
                                    onDeleteAttachment(entry.id, attachment.id)
                                }
                                onDownloadAttachment={attachment =>
                                    onDownloadAttachment(entry.id, attachment.id)
                                }
                                onPreviewAttachment={attachment =>
                                    onPreviewAttachment(entry.id, attachment.id)
                                }
                                readOnly={readOnly}
                            />
                        )}
                    </Fragment>
                )}
            </PaneContent>
            <PaneFooter>
                <ActionBar>
                    {!editing && entry && (
                        <Button
                            onClick={onEdit}
                            icon="edit"
                            disabled={readOnly || entry.parentID === trashID}
                        >
                            {t("vault-ui.entry.edit")}
                        </Button>
                    )}
                    {editing && (
                        <Fragment>
                            <div>
                                <Button
                                    disabled={readOnly || hasUntitledFields || duplicateFieldIDs.size > 0}
                                    icon="tick"
                                    intent={Intent.PRIMARY}
                                    onClick={onSaveEdit}
                                    title={
                                        readOnly
                                            ? t("vault-ui.entry.save-disabled-title.readonly")
                                            : saveDisabledReason || undefined
                                    }
                                >
                                    {t("vault-ui.entry.save")}
                                </Button>
                                <Button onClick={onCancelEdit}>{t("vault-ui.entry.cancel-edit")}</Button>
                                {saveDisabledReason && (
                                    <SaveDisabledReason className={Classes.TEXT_MUTED}>{saveDisabledReason}</SaveDisabledReason>
                                )}
                            </div>
                            {entry && !entry.isNew && (
                                <ConfirmButton
                                    danger
                                    description={t("vault-ui.entry.trash-move.message")}
                                    disabled={readOnly}
                                    icon="trash"
                                    onClick={() => onMoveEntryToTrash(entry.id)}
                                    primaryAction={t("vault-ui.entry.trash-move.trash-btn")}
                                    title={t("vault-ui.entry.trash-move.title")}
                                />
                            )}
                        </Fragment>
                    )}
                </ActionBar>
            </PaneFooter>
        </>
    );
};

export const EntryDetails = () => {
    const { editing, entry } = useCurrentEntry();
    const {
        attachments: supportsAttachments,
        attachmentsMaxSize,
        onAddAttachments,
        readOnly
    } = useContext(VaultContext);
    const { getInputProps, getRootProps, isDragActive } = useDropzone({
        // Files straight from the event. The default reader asks the browser for a file
        // system handle first, and for a dropped file that fails ("Cannot read properties
        // of undefined (reading 'getFile')"), so nothing was ever added.
        getFilesFromEvent: async (event) => {
            const { dataTransfer, target } = event as { dataTransfer?: DataTransfer; target?: EventTarget };
            const files = dataTransfer ? dataTransfer.files : (target as HTMLInputElement)?.files;
            return Array.from(files ?? []);
        },
        maxSize: attachmentsMaxSize,
        noClick: true,
        onDrop: files => {
            entry && onAddAttachments(entry.id, files);
        }
    });
    return (
        <ErrorBoundary>
            <PaneContainer {...(!editing && supportsAttachments ? getRootProps() : {})}>
                {!editing && (
                    <Fragment>
                        <AttachmentDropZone visible={isDragActive && !readOnly}>
                            <Icon icon="compressed" iconSize={30} />
                            <span>{t("vault-ui.attachments.drop-files")}</span>
                        </AttachmentDropZone>
                        <input {...getInputProps()} />
                    </Fragment>
                )}
                {entry && (
                    <EntryDetailsContent />
                ) || (
                    <PaneContent>
                        <NonIdealState
                            icon="document"
                            title={t("vault-ui.entry.none-selected.title")}
                            description={t("vault-ui.entry.none-selected.message")}
                        />
                    </PaneContent>
                )}
            </PaneContainer>
        </ErrorBoundary>
    );
};

