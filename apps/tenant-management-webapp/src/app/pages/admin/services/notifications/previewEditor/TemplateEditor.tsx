import React, { FunctionComponent, useCallback, useEffect, useRef, useState } from 'react';
import useWindowDimensions from '@lib/useWindowDimensions';
import { useDispatch, useSelector } from 'react-redux';
import { v4 as uuid } from 'uuid';
import {
  TemplateEditorContainer,
  MonacoDiv,
  EditTemplateActions,
  MonacoDivBody,
  TemplateEditorTitle,
  TemplatePropertiesActions,
  TemplatePropertiesGrid,
  TemplatePropertiesSummary,
  BodyEditorFooter,
  CheckboxRow,
  CheckboxHint,
} from './styled-components';
import { AppDispatch, RootState } from '@store/index';
import { connectAgent, disconnectAgent, startThread } from '@store/agent/actions';
import { agentConnectedSelector, threadSelector } from '@store/agent/selectors';
import {
  TemplateAITab,
  EmailTemplateProposal,
  EMAIL_TEMPLATE_AGENT_ID,
  findLatestProposalMessage,
} from './TemplateAITab';
import { UploadFileService } from '@store/file/actions';
import { Attachment, Message } from '@core-services/app-common';
import { AnyAction } from 'redux';

import MonacoEditor, { useMonaco } from '@monaco-editor/react';
import { FullPagePane } from '@components/FullPagePane';
import { languages } from 'monaco-editor';
import { buildSuggestions, toVariablePaths, triggerInScope } from '@lib/autoComplete';
import { Template, baseTemplate } from '@store/notification/models';
import { SaveFormModal } from '@components/saveModal';
import { subjectEditorConfig, bodyEditorConfig } from './config';
import { Tab, Tabs } from '@components/Tabs';
import {
  GoabAccordion,
  GoabButton,
  GoabButtonGroup,
  GoabBadge,
  GoabFormItem,
  GoabCheckbox,
  GoabIcon,
  GoabTooltip,
} from '@abgov/react-components';
import { areObjectsEqual } from '@lib/objectUtil';
import emailWrapper from './templates/email-wrapper.hbs';
import { GoabCheckboxOnChangeDetail } from '@abgov/ui-components-common';

const EMPTY_PROPERTY_LABEL = '(empty)';

const buildPropertiesSummary = (template?: { subject?: string; title?: string; subtitle?: string }): string =>
  [
    `Subject: ${template?.subject || EMPTY_PROPERTY_LABEL}`,
    `Title: ${template?.title || EMPTY_PROPERTY_LABEL}`,
    `Subtitle: ${template?.subtitle || EMPTY_PROPERTY_LABEL}`,
  ].join('  \u00b7  ');

interface TemplateEditorProps {
  modelOpen: boolean;
  mainTitle: string;
  onSubjectChange: (value: string, channel: string) => void;
  onTitleChange: (value: string, channel: string) => void;
  onSubtitleChange: (value: string, channel: string) => void;
  onBodyChange: (value: string, channel: string) => void;

  setPreview: (channel: string) => void;
  templates: Template;
  validChannels: string[];

  saveCurrentTemplate?: () => void;
  resetToSavedAction: () => void;
  eventTemplateFormState?: { saveOrAddActionText: string; cancelOrBackActionText: string; mainTitle: string };
  savedTemplates: Template;
  initialChannel: string;
  saveAndReset: (closeEventModal?: boolean) => void;
  validateEventTemplateFields?: () => boolean;
  actionButtons?: JSX.Element;
  // eslint-disable-next-line
  errors?: any;
  serviceName?: string;
  notificationTypeId?: string;
  onAISaved?: (proposal: EmailTemplateProposal) => void;
  previewVisible?: boolean;
  onTogglePreview?: () => void;
  // eslint-disable-next-line
  eventSuggestion?: any;
}

export const TemplateEditor: FunctionComponent<TemplateEditorProps> = ({
  modelOpen,
  mainTitle,
  onSubjectChange,
  onTitleChange,
  onSubtitleChange,
  onBodyChange,
  setPreview,
  templates,
  validChannels,
  eventTemplateFormState,
  saveCurrentTemplate,
  resetToSavedAction,
  savedTemplates,
  initialChannel,
  saveAndReset,
  validateEventTemplateFields,
  errors,
  serviceName,
  notificationTypeId,
  onAISaved,
  eventSuggestion,
  previewVisible = true,
  onTogglePreview,
}) => {
  const [aiThreadId, setAiThreadId] = useState<string>(uuid());
  const agentName = EMAIL_TEMPLATE_AGENT_ID;
  const dispatch = useDispatch<AppDispatch>();
  const { height } = useWindowDimensions();
  const editorHeight = height - 200;
  const monaco = useMonaco();
  const bodyEditorHintText =
    "GOA default header and footer wrapper is applied if the template doesn't include proper <html> opening and closing tags";

  const agentConnected = useSelector(agentConnectedSelector);
  const notificationEmailAIEnabled = useSelector(
    (state: RootState) => state.config.featureFlags?.NotificationEmailAI === true,
  );
  const thread = useSelector((state: RootState) => threadSelector(state, aiThreadId));
  const [appliedProposalId, setAppliedProposalId] = useState<string | null>(null);
  const [aiDraft, setAiDraft] = useState('');

  useEffect(() => {
    if (monaco) {
      const provider = monaco.languages.registerCompletionItemProvider('handlebars', {
        triggerCharacters: ['{{', '.'],
        provideCompletionItems: (model, position) => {
          const textUntilPosition = model.getValueInRange({
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: position.lineNumber,
            endColumn: position.column,
          });
          const suggestions = triggerInScope(textUntilPosition, position.lineNumber)
            ? buildSuggestions(monaco, eventSuggestion, model, position)
            : [];

          return {
            suggestions,
          } as languages.ProviderResult<languages.CompletionList>;
        },
      });
      return function cleanup() {
        provider.dispose();
      };
    }
  }, [monaco, eventSuggestion]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [saveModal, setSaveModal] = useState(false);
  const [useDefaultTemplate, setUseDefaultTemplate] = useState(false);
  // Keyed by channel name (email/sms/bot) so each tab's accordion opens/closes independently.
  const [propertiesOpenMap, setPropertiesOpenMap] = useState<Record<string, boolean>>({});

  const setPropertiesOpenFor = (channel: string, open: boolean) => {
    setPropertiesOpenMap((prev) => ({ ...prev, [channel]: open }));
  };

  const anyPropertiesOpen = Object.values(propertiesOpenMap).some(Boolean);
  const hasPropertyErrors = !!(errors?.['subject'] || errors?.['title'] || errors?.['subtitle']);

  // Make the metadata fields immediately available each time the modal opens.
  // Keyed on modelOpen only - keying on templates would re-collapse the section on every keystroke.
  useEffect(() => {
    setPropertiesOpenMap(Object.fromEntries(validChannels.map((channel) => [channel, true])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelOpen]);

  useEffect(() => {
    if (initialChannel) {
      setPreview(initialChannel);
    }
  }, [initialChannel]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (modelOpen) {
      setActiveIndex(0);

      const emailBody = templates?.email?.body || '';
      const isDefaultTemplate = emailBody.trim() === emailWrapper.trim();

      setUseDefaultTemplate(isDefaultTemplate);
    } else {
      setActiveIndex(-1);
    }
  }, [modelOpen, templates]);

  // The socket is opened lazily when the user lands on the AI (Email) tab (see
  // the Tabs changeTabCallback below). The host modal keeps this component
  // mounted and only toggles CSS display, so closing the modal does NOT unmount
  // us. Tear the socket down when the modal closes (modelOpen -> false), and
  // also on unmount (e.g. navigating away entirely) as a safety net.
  useEffect(() => {
    if (!notificationEmailAIEnabled) return;
    if (!modelOpen) {
      dispatch(disconnectAgent());
      return;
    }
    return () => {
      dispatch(disconnectAgent());
    };
  }, [dispatch, notificationEmailAIEnabled, modelOpen]);

  // Tracks whether the agent socket has been requested for the current modal
  // session so we only connect once, on the first visit to the AI tab.
  const agentConnectionRequested = useRef(false);

  // A fresh thread starts the AI chat without earlier context: when the modal opens, and when the user resets the chat.
  const startFreshAiThread = useCallback(() => {
    const newThreadId = uuid();
    setAiThreadId(newThreadId);
    dispatch(startThread(agentName, newThreadId));
    setAppliedProposalId(null);
    setAiDraft('');
  }, [dispatch, agentName]);

  useEffect(() => {
    if (notificationEmailAIEnabled && modelOpen) {
      startFreshAiThread();
      agentConnectionRequested.current = false;
    }
  }, [modelOpen, notificationEmailAIEnabled, startFreshAiThread]);

  // An earlier chat's proposals were applied, or passed over, when it ran; opening it must not apply its last one again.
  const openEarlierAiThread = useCallback((threadId: string, messages: Message[]) => {
    setAiThreadId(threadId);
    setAppliedProposalId(findLatestProposalMessage(messages)?.id ?? null);
    setAiDraft('');
  }, []);

  const switchTabPreview = (value) => {
    setPreview(value);
  };

  const tabNames = { sms: 'SMS', bot: 'Bot', email: 'Email' };
  const titleNames = { sms: ' SMS', bot: ' bot', email: 'n email' };

  const hasEmailChannel = validChannels.includes('email');

  const getHandlebarsVariables = (): string[] => toVariablePaths(eventSuggestion || []);

  const handleAttachmentUpload = useCallback(
    async (file: File): Promise<Attachment> => {
      const type = file.type.startsWith('image/') ? 'image' : 'file';
      const { uploadedFile, dataUrl } = await dispatch(
        UploadFileService({ type: 'agent-attachments', file, recordId: aiThreadId }) as unknown as AnyAction,
      );
      return {
        urn: uploadedFile.urn,
        filename: uploadedFile.filename || file.name,
        type,
        thumbnailUrl: type === 'image' ? dataUrl : undefined,
      };
    },
    [dispatch, aiThreadId],
  );

  const saveChangesAction = () => {
    saveCurrentTemplate();
  };

  const resetSavedAction = () => {
    resetToSavedAction();
  };

  let radioOptions = [];

  if (templates) {
    radioOptions = validChannels.map((eventKey, index) => {
      return {
        name: eventKey,
        display: tabNames[eventKey],
        subject: templates[eventKey]?.subject,
        body: templates[eventKey]?.body,
        label: eventKey,
        key: index,
        title: templates[eventKey]?.title,
        subtitle: templates[eventKey]?.subtitle,
        dataTestId: `${eventKey}-radio-button`,
      };
    });
  } else return null;

  return (
    <TemplateEditorContainer $propertiesOpen={anyPropertiesOpen}>
      <GoabFormItem label="">
        <Tabs
          activeIndex={activeIndex}
          actions={
            onTogglePreview && (
              <GoabButton
                type="tertiary"
                size="compact"
                leadingIcon={previewVisible ? 'eye-off' : 'eye'}
                testId="toggle-email-preview"
                onClick={onTogglePreview}
              >
                {previewVisible ? 'Hide preview' : 'Preview email'}
              </GoabButton>
            )
          }
          changeTabCallback={(index: number) => {
            if (index < validChannels.length) {
              switchTabPreview(validChannels[index]);
            } else if (notificationEmailAIEnabled && !agentConnectionRequested.current) {
              // AI (Email) tab selected — open the socket lazily on first visit.
              agentConnectionRequested.current = true;
              dispatch(connectAgent());
            }
          }}
        >
          {radioOptions.map((item, key) => {
            const isPropertiesOpen = propertiesOpenMap[item.name] ?? true;
            // The body editor takes the space the properties section is not using.
            const bodyEditorHeight = isPropertiesOpen
              ? 'max(200px, calc(100vh - 450px))'
              : 'max(200px, calc(100vh - 340px))';

            return (
              <Tab
                data-testid={`${item.display}-tab`}
                key={item.name}
                label={
                  <div style={{ display: 'flex', flexDirection: 'row' }}>
                    <div>{item.display}</div>
                    <div style={{ margin: '3px 0 0 5px' }}>
                      {(savedTemplates[item.name]?.body !== templates[item.name]?.body ||
                        savedTemplates[item.name]?.subject !== templates[item.name]?.subject) &&
                      item.body?.length !== 0 &&
                      item.subject?.length !== 0 ? (
                        <div>
                          <div className="mobile">
                            <GoabBadge content="" type="information" icon={false} emphasis="subtle" />
                          </div>
                          <div className="desktop">
                            <GoabBadge content="Unsaved" type="information" icon={false} emphasis="subtle" />
                          </div>
                        </div>
                      ) : (
                        (item.body?.length === 0 || item.subject?.length === 0) && (
                          <div>
                            <div className="mobile">
                              <GoabBadge type="important" icon />
                            </div>
                            <div className="desktop">
                              <GoabBadge type="important" content="Unfilled" icon />
                            </div>
                          </div>
                        )
                      )}
                    </div>
                  </div>
                }
              >
                <TemplateEditorTitle data-testid="modal-title">{`${mainTitle}${
                  titleNames[item.name] || ''
                } template--${serviceName}`}</TemplateEditorTitle>

                <>
                  <GoabAccordion
                    heading={`${item.display} properties`}
                    headingSize="small"
                    headingType="filled"
                    iconPosition="left"
                    maxWidth="none"
                    mb="s"
                    open={isPropertiesOpen}
                    onChange={(open) => setPropertiesOpenFor(item.name, open)}
                    testId={`${item.name}-template-properties`}
                    headingContent={
                      !isPropertiesOpen && (
                        <TemplatePropertiesSummary data-testid={`${item.name}-template-properties-values`}>
                          {buildPropertiesSummary(templates[item.name])}
                        </TemplatePropertiesSummary>
                      )
                    }
                    actions={
                      !isPropertiesOpen &&
                      hasPropertyErrors && (
                        <TemplatePropertiesActions>
                          <GoabBadge
                            type="emergency"
                            content="Error"
                            icon
                            testId={`${item.name}-template-properties-error`}
                          />
                        </TemplatePropertiesActions>
                      )
                    }
                  >
                    <TemplatePropertiesGrid data-testid="template-properties-grid">
                      <GoabFormItem error={errors['subject'] ?? ''} label="Subject" mb="s">
                        <MonacoDiv data-testid="templated-editor-subject">
                          <MonacoEditor
                            language={item.name === 'slack' ? 'markdown' : 'handlebars'}
                            data-testid="templated-editor-subject"
                            onChange={(value) => {
                              onSubjectChange(value, item.name);
                            }}
                            value={templates[item.name]?.subject}
                            {...subjectEditorConfig}
                          />
                        </MonacoDiv>
                      </GoabFormItem>

                      <GoabFormItem error={errors['title'] ?? ''} label="Title" mb="s">
                        <MonacoDiv data-testid="templated-editor-title">
                          <MonacoEditor
                            language={item.name === 'slack' ? 'markdown' : 'handlebars'}
                            data-testid="templated-editor-title"
                            onChange={(value) => {
                              onTitleChange(value, item.name);
                            }}
                            value={templates[item.name]?.title}
                            {...subjectEditorConfig}
                          />
                        </MonacoDiv>
                      </GoabFormItem>

                      <GoabFormItem error={errors['subtitle'] ?? ''} label="Subtitle" mb="s">
                        <MonacoDiv data-testid="templated-editor-subtitle">
                          <MonacoEditor
                            language={item.name === 'slack' ? 'markdown' : 'handlebars'}
                            data-testid="templated-editor-subtitle"
                            onChange={(value) => {
                              onSubtitleChange(value, item.name);
                            }}
                            value={templates[item.name]?.subtitle}
                            {...subjectEditorConfig}
                          />
                        </MonacoDiv>
                      </GoabFormItem>
                    </TemplatePropertiesGrid>

                    {item.name === 'email' &&
                      (() => {
                        const emailBody = templates[item.name]?.body ?? '';
                        const isDefaultTemplate = emailBody.trim() === emailWrapper.trim();
                        const isBodyNotEmpty = emailBody.trim().length > 0 && !isDefaultTemplate;

                        return (
                          <BodyEditorFooter>
                            <CheckboxRow>
                              <GoabCheckbox
                                size="compact"
                                name="use-default-template"
                                checked={useDefaultTemplate}
                                data-testid="default-template-checkbox"
                                onChange={(detail: GoabCheckboxOnChangeDetail) => {
                                  setUseDefaultTemplate(detail.checked);
                                  onBodyChange(detail.checked ? emailWrapper : '', item.name);
                                }}
                                text="Use default template to edit header and footer"
                                disabled={isBodyNotEmpty}
                              />
                              <GoabTooltip content={bodyEditorHintText} position="top">
                                <GoabIcon type="information-circle" ariaLabel="About default template" />
                              </GoabTooltip>
                              {isBodyNotEmpty && (
                                <CheckboxHint>(Clear the current body to enable)</CheckboxHint>
                              )}
                            </CheckboxRow>
                          </BodyEditorFooter>
                        );
                      })()}
                  </GoabAccordion>

                  <GoabFormItem error={errors['body'] ?? ''} mb={'s'} label="">
                    <FullPagePane
                      label="Body"
                      heading="Body"
                      testId="notification-body-editor"
                      height={bodyEditorHeight}
                    >
                      <MonacoDivBody data-testid="templated-editor-body">
                        <MonacoEditor
                          language={item.name === 'slack' ? 'markdown' : 'handlebars'}
                          value={templates[item.name]?.body}
                          onChange={(value, event) => {
                            onBodyChange(value, item.name);
                          }}
                          {...bodyEditorConfig}
                        />
                      </MonacoDivBody>
                    </FullPagePane>
                  </GoabFormItem>
                </>
              </Tab>
            );
          })}
          {hasEmailChannel && notificationEmailAIEnabled && (
            <Tab label="AI (Email)">
              <TemplateAITab
                threadId={aiThreadId}
                templates={templates}
                handlebarsVariables={getHandlebarsVariables()}
                notificationType={serviceName ?? ''}
                notificationTypeId={notificationTypeId}
                height={editorHeight}
                disabled={!agentConnected || !thread}
                appliedProposalId={appliedProposalId}
                draft={aiDraft}
                onDraftChange={setAiDraft}
                onApply={(id) => setAppliedProposalId(id)}
                onProposal={(proposal: EmailTemplateProposal) => {
                  if (proposal.subject !== undefined) onSubjectChange(proposal.subject, 'email');
                  if (proposal.title !== undefined) onTitleChange(proposal.title, 'email');
                  if (proposal.subtitle !== undefined) onSubtitleChange(proposal.subtitle, 'email');
                  if (proposal.body !== undefined) onBodyChange(proposal.body, 'email');
                  onAISaved?.(proposal);
                }}
                onAttachmentUpload={handleAttachmentUpload}
                onReset={startFreshAiThread}
                onOpenChat={openEarlierAiThread}
              />
            </Tab>
          )}
        </Tabs>
      </GoabFormItem>
      <EditTemplateActions>
        <GoabButtonGroup alignment="end">
          <GoabButton
            size="compact"
            onClick={() => {
              if (JSON.stringify(savedTemplates) !== JSON.stringify(templates)) {
                setSaveModal(true);
              } else {
                templates = baseTemplate;
                resetSavedAction();
              }
            }}
            testId="template-form-close"
            type="secondary"
          >
            {eventTemplateFormState.cancelOrBackActionText}
          </GoabButton>
          <GoabButton
            size="compact"
            onClick={() => {
              saveAndReset(true);
            }}
            type="primary"
            testId="template-form-save"
            disabled={!validateEventTemplateFields() || areObjectsEqual(savedTemplates, templates)}
          >
            {eventTemplateFormState.saveOrAddActionText}
          </GoabButton>
        </GoabButtonGroup>
      </EditTemplateActions>

      <SaveFormModal
        open={saveModal}
        onDontSave={() => {
          resetSavedAction();
          setSaveModal(false);
        }}
        onSave={() => {
          saveChangesAction();
          saveAndReset(true);
          setSaveModal(false);
        }}
        onCancel={() => {
          setSaveModal(false);
        }}
        saveDisable={!validateEventTemplateFields()}
      />
    </TemplateEditorContainer>
  );
};
