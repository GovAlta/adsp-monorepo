import React, { useEffect, useState, useCallback } from 'react';
import { isAxiosError } from 'axios';
import {
  TemplateEditorContainerPdf,
  EditTemplateActions,
  MonacoDivBody,
  PdfEditorLabelWrapper,
  PdfEditActionLayout,
  GeneratorStyling,
  PDFTitle,
  PdfEditorHeader,
  ButtonRight,
  EditorLHSWrapper,
} from '../../styled-components';
import { useDispatch, useSelector } from 'react-redux';
import MonacoEditor, { useMonaco } from '@monaco-editor/react';
import { PdfTemplate } from '@store/pdf/model';
import { languages } from 'monaco-editor';
import { buildSuggestions, triggerInScope, convertToEditorSuggestion } from '@lib/autoComplete';
import { GoabButton, GoabFormItem, GoabButtonGroup, GoabBadge } from '@abgov/react-components';
import { Tab, Tabs } from '@components/Tabs';
import { SaveFormModal } from '@components/saveModal';
import { PDFConfigForm } from './PDFConfigForm';
import { bodyEditorConfig } from './config';
import GeneratedPdfList from '../generatedPdfList';
import { DeleteModal } from '@components/DeleteModal';
import { agentConnectedSelector, threadSelector, messagesSelector } from '@store/agent/selectors';
import { connectAgent, disconnectAgent, messageAgent, startThread } from '@store/agent/actions';
import { ErrorNotification } from '@store/notifications/actions';
import { AgentChat, Attachment, UserContent } from '@core-services/app-common';

import {
  deletePdfFilesService,
  getPdfTemplates,
  getCorePdfTemplates,
  updatePdfTemplate,
  setPdfDisplayFileId,
  updateTempTemplate,
} from '@store/pdf/action';

import { RootState, AppDispatch } from '@store/index';
import { FetchFileService, UploadFileService } from '@store/file/actions';
import { useNavigate, useParams } from 'react-router-dom';
import { useDebounce } from '@lib/useDebounce';
import { selectPdfTemplateById, selectCorePdfTemplateById } from '@store/pdf/selectors';
import { CustomLoader } from '@components/CustomLoader';
import { FullPagePane } from '@components/FullPagePane';
import { AgentChatStatusBar } from '@components/AgentChatStatusBar';
import { useAgentRequestQueue } from '@components/useAgentRequestQueue';
import useWindowDimensions from '@lib/useWindowDimensions';
import { v4 as uuid } from 'uuid';

const TEMPLATE_RENDER_DEBOUNCE_TIMER = 500; // ms
const PDF_AGENT_ID = 'pdfGenerationAgent';

const resolveAttachmentType = (file: File): Attachment['type'] => (file.type.startsWith('image/') ? 'image' : 'file');

// Images may be embedded in the template and fetched anonymously by the PDF renderer (via the
// fileId helper), so they go to the pdf-template-assets type (anonymous read, no retention),
// falling back to agent-attachments where that type is not registered. Documents are design
// references for the agent only and stay in the protected agent-attachments type.
const getFileTypesForAttachment = (type: Attachment['type']): string[] =>
  type === 'image' ? ['pdf-template-assets', 'agent-attachments'] : ['agent-attachments'];

interface TemplateEditorProps {
  //eslint-disable-next-line
  errors?: any;
  previewVisible?: boolean;
  onTogglePreview?: () => void;
}

// A segment that has never been set comes back undefined, while Monaco reports an empty editor as
// ''. Treat those as the same so an untouched tab is not flagged as an edit — otherwise Save is
// enabled on load and writes '' over segments the user never opened.
const isSegmentUpdated = (prev?: string, next?: string): boolean => (prev ?? '') !== (next ?? '');

const isPDFUpdated = (prev: PdfTemplate, next: PdfTemplate): boolean => {
  return (
    isSegmentUpdated(prev?.template, next?.template) ||
    isSegmentUpdated(prev?.header, next?.header) ||
    isSegmentUpdated(prev?.footer, next?.footer) ||
    isSegmentUpdated(prev?.additionalStyles, next?.additionalStyles) ||
    isSegmentUpdated(prev?.variables, next?.variables)
  );
};

export const TemplateEditor = ({
  errors,
  previewVisible = true,
  onTogglePreview,
}: TemplateEditorProps): JSX.Element => {
  const dispatch = useDispatch<AppDispatch>();

  const { height } = useWindowDimensions();
  const [threadId, setThreadId] = useState(() => uuid());

  const thread = useSelector((state: RootState) => threadSelector(state, threadId));
  const messages = useSelector((state: RootState) => messagesSelector(state, threadId));

  useEffect(() => {
    if (!thread) {
      dispatch(startThread(PDF_AGENT_ID, threadId));
    }
  }, [dispatch, thread, threadId]);

  const { id } = useParams<{ id: string }>();
  const monaco = useMonaco();
  const [saveModal, setSaveModal] = useState({ visible: false, closeEditor: false });
  const [customIndicator, setCustomIndicator] = useState<boolean>(false);

  const pdfTemplate = useSelector((state) => selectPdfTemplateById(state, id) || selectCorePdfTemplateById(state, id));

  // clean-code-ignore: 2.18 — pdfTemplate is a plain object deserialized from the pdf-service
  // response (seven string fields, no methods or non-serializable values), so a JSON round trip is
  // an adequate deep clone and avoids pulling in lodash for it.
  const [tmpTemplate, setTmpTemplate] = useState(JSON.parse(JSON.stringify(pdfTemplate || {})));

  const agentContext = { pdfDefinitionId: tmpTemplate.id, targetName: tmpTemplate.name };
  const requestQueue = useAgentRequestQueue({
    agentId: PDF_AGENT_ID,
    threadId,
    context: agentContext,
    targetId: tmpTemplate.id,
    onOpenChat: (openedThreadId) => setThreadId(openedThreadId),
    onNewChat: () => setThreadId(uuid()),
  });

  const suggestion =
    pdfTemplate && pdfTemplate.variables && convertToEditorSuggestion(JSON.parse(pdfTemplate.variables));

  const elementIndicator = useSelector((state: RootState) => {
    return state?.session?.elementIndicator;
  });

  const notifications = useSelector((state: RootState) => state.notifications.notifications);
  const [showDeleteConfirmation, setShowDeleteConfirmation] = useState(false);
  const debouncedTmpTemplate = useDebounce(tmpTemplate, TEMPLATE_RENDER_DEBOUNCE_TIMER);
  const tempPdfTemplate = useSelector((state: RootState) => state?.pdf?.tempTemplate);
  const [EditorError, setEditorError] = useState<Record<string, string>>({
    testData: null,
  });
  const handleAgentSend = useCallback(
    (tid: string, context: Record<string, unknown>, content: UserContent) => {
      dispatch(messageAgent(tid, context, content));
    },
    [dispatch],
  );

  const notifyAttachmentUploadError = useCallback(
    (err: unknown) => {
      dispatch(ErrorNotification({ message: err instanceof Error ? err.message : String(err) }));
    },
    [dispatch],
  );

  const handleAttachmentUpload = useCallback(
    async (file: File): Promise<Attachment> => {
      const type = resolveAttachmentType(file);
      const fileTypes = getFileTypesForAttachment(type);
      for (let i = 0; i < fileTypes.length; i++) {
        try {
          const { uploadedFile, dataUrl } = await dispatch(
            UploadFileService({
              type: fileTypes[i],
              file,
              recordId: tmpTemplate.id,
            }),
          );
          return {
            urn: uploadedFile.urn,
            filename: uploadedFile.filename || file.name,
            type,
            thumbnailUrl: type === 'image' ? dataUrl : undefined,
          };
        } catch (err) {
          // 404 means the file type is not registered in this environment (e.g. the pdf-service
          // that registers pdf-template-assets has not been deployed); fall back to the next type.
          const isMissingType = isAxiosError(err) && err.response?.status === 404;
          if (!isMissingType || i === fileTypes.length - 1) {
            notifyAttachmentUploadError(err);
            throw err;
          }
        }
      }
      throw new Error('Attachment upload failed.');
    },
    [dispatch, tmpTemplate.id, notifyAttachmentUploadError],
  );

  useEffect(() => {
    dispatch(connectAgent());
    return () => {
      dispatch(disconnectAgent());
    };
  }, [dispatch]);

  useEffect(() => {
    if (!pdfTemplate) {
      dispatch(getPdfTemplates());
      dispatch(getCorePdfTemplates());
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // clean-code-ignore: 2.18 — see the note on the useState initializer above.
    setTmpTemplate(JSON.parse(JSON.stringify(pdfTemplate || {})));
  }, [pdfTemplate]);

  useEffect(() => {
    if (saveModal.closeEditor) {
      cancel();
    }
  }, [saveModal]); // eslint-disable-line react-hooks/exhaustive-deps

  const reloadFile = useSelector((state: RootState) => state.pdf?.reloadFile);

  const savePdfTemplate = (value, options = null) => {
    const saveObject = JSON.parse(JSON.stringify(value));
    dispatch(updatePdfTemplate(saveObject, options));
  };

  const navigate = useNavigate();

  const cancel = () => {
    dispatch(setPdfDisplayFileId(null));
    navigate('/admin/services/pdf?templates=true');
  };

  useEffect(() => {
    // If there are any errors in the temp template, we shall prevent preview and PDF generation.
    if (EditorError?.testData) {
      dispatch(updateTempTemplate(null));
      return;
    }

    // Sync tmpTemplate component status with the counterpart in the redux
    if (isPDFUpdated(tempPdfTemplate, tmpTemplate)) {
      dispatch(updateTempTemplate(tmpTemplate));
    }

    setCustomIndicator(false);
  }, [debouncedTmpTemplate, EditorError.testData]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (reloadFile && reloadFile[pdfTemplate.id]) {
      dispatch(FetchFileService(reloadFile[pdfTemplate.id]));
    }
  }, [reloadFile]); // eslint-disable-line react-hooks/exhaustive-deps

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
            ? buildSuggestions(monaco, suggestion, model, position)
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
  }, [monaco, suggestion]);

  const monacoHeight = `calc(100vh - 356px${notifications.length > 0 ? ' - 80px' : ''})`;
  const fileHistHeight = `calc(100vh - 428px${notifications.length > 0 ? ' - 80px' : ''})`;
  const pdfList = useSelector((state: RootState) =>
    state.pdf?.jobs?.filter((job) => job.templateId === pdfTemplate.id),
  );

  const backButtonDisabled = () => {
    if (!elementIndicator) return false;

    if (elementIndicator?.show) return true;

    return false;
  };
  const latestNotification = useSelector(
    (state: RootState) => state.notifications?.notifications[state.notifications?.notifications?.length - 1],
  );
  const agentConnected = useSelector(agentConnectedSelector);
  const Height = latestNotification && !latestNotification.disabled ? 91 : 0;

  return (
    <>
      <TemplateEditorContainerPdf style={{ height: `calc(100vh - ${Height}px)` }}>
        <EditorLHSWrapper>
          <section>
            {customIndicator && <CustomLoader />}
            <PdfEditorHeader>
              <PDFTitle>PDF / Template Editor</PDFTitle>
              {onTogglePreview && (
                <GoabButton
                  type="tertiary"
                  size="compact"
                  leadingIcon={previewVisible ? 'eye-off' : 'eye'}
                  testId="toggle-pdf-preview"
                  onClick={onTogglePreview}
                >
                  {previewVisible ? 'Hide preview' : 'Show preview'}
                </GoabButton>
              )}
            </PdfEditorHeader>
            <hr />

            {pdfTemplate && <PDFConfigForm template={pdfTemplate} />}
            <GoabFormItem label="">
              <Tabs activeIndex={0}>
                <Tab testId={`pdf-edit-header`} label={<PdfEditorLabelWrapper>Header</PdfEditorLabelWrapper>}>
                  <GoabFormItem error={errors?.header ?? ''} label="">
                    <div>
                      {pdfTemplate && (
                        <FullPagePane label="Header" testId="pdf-header-editor" height={monacoHeight}>
                          <MonacoDivBody>
                            <MonacoEditor
                              height="100%"
                              language={'handlebars'}
                              value={tmpTemplate?.header}
                              data-testid="templateForm-header"
                              onChange={(value) => {
                                setTmpTemplate({ ...tmpTemplate, header: value });
                              }}
                              {...bodyEditorConfig}
                            />
                          </MonacoDivBody>
                        </FullPagePane>
                      )}
                    </div>
                  </GoabFormItem>
                </Tab>
                <Tab testId={`pdf-edit-body`} label={<PdfEditorLabelWrapper>Body</PdfEditorLabelWrapper>}>
                  <GoabFormItem error={errors?.body ?? null} label="">
                    <FullPagePane label="Body" testId="pdf-body-editor" height={monacoHeight}>
                      <MonacoDivBody>
                        <MonacoEditor
                          height="100%"
                          language={'handlebars'}
                          value={tmpTemplate?.template}
                          data-testid="templateForm-body"
                          onChange={(value) => {
                            setTmpTemplate({ ...tmpTemplate, template: value });
                          }}
                          {...bodyEditorConfig}
                        />
                      </MonacoDivBody>
                    </FullPagePane>
                  </GoabFormItem>
                </Tab>
                <Tab testId={`pdf-edit-footer`} label={<PdfEditorLabelWrapper>Footer</PdfEditorLabelWrapper>}>
                  <GoabFormItem error={errors?.footer ?? ''} label="">
                    <FullPagePane label="Footer" testId="pdf-footer-editor" height={monacoHeight}>
                      <MonacoDivBody>
                        <MonacoEditor
                          language={'handlebars'}
                          value={tmpTemplate?.footer}
                          data-testid="templateForm-footer"
                          onChange={(value) => {
                            setTmpTemplate({ ...tmpTemplate, footer: value });
                          }}
                          {...bodyEditorConfig}
                        />
                      </MonacoDivBody>
                    </FullPagePane>
                  </GoabFormItem>
                </Tab>
                <Tab testId={`pdf-edit-css`} label={<PdfEditorLabelWrapper>CSS</PdfEditorLabelWrapper>}>
                  <GoabFormItem error={errors?.body ?? null} label="">
                    <FullPagePane label="CSS" testId="pdf-css-editor" height={monacoHeight}>
                      <MonacoDivBody>
                        <MonacoEditor
                          language={'handlebars'}
                          value={tmpTemplate?.additionalStyles}
                          data-testid="templateForm-css"
                          onChange={(value) => {
                            setTmpTemplate({ ...tmpTemplate, additionalStyles: value });
                          }}
                          {...bodyEditorConfig}
                        />
                      </MonacoDivBody>
                    </FullPagePane>
                  </GoabFormItem>
                </Tab>
                <Tab testId={`pdf-test-generator`} label={<PdfEditorLabelWrapper>Test data</PdfEditorLabelWrapper>}>
                  <GoabFormItem error={errors?.body ?? EditorError?.testData ?? null} label="">
                    <FullPagePane label="Test data" testId="pdf-test-data-editor" height={monacoHeight}>
                      <MonacoDivBody>
                        <MonacoEditor
                          data-testid="form-schema"
                          value={tmpTemplate?.variables}
                          onChange={(value) => {
                            setTmpTemplate({ ...tmpTemplate, variables: value });
                          }}
                          onValidate={(makers) => {
                            if (makers.length !== 0) {
                              setEditorError({
                                testData: `Invalid JSON: col ${makers[0]?.endColumn}, line: ${makers[0]?.endLineNumber}, ${makers[0]?.message}`,
                              });
                            } else {
                              setEditorError({
                                testData: null,
                              });
                            }
                          }}
                          language="json"
                          {...bodyEditorConfig}
                        />
                      </MonacoDivBody>
                    </FullPagePane>
                  </GoabFormItem>
                </Tab>

                <Tab
                  label={
                    <span>
                      AI
                      <GoabBadge type="important" ml="xs" mt="2xs" content="Alpha" icon={false} />
                    </span>
                  }
                  data-testid="form-editor-agent-tab"
                  isTightContent={true}
                >
                  <div style={{ height: height - 400 }}>
                    <AgentChat
                      key={threadId}
                      threadId={threadId}
                      context={agentContext}
                      messages={messages}
                      disabled={!agentConnected || !thread}
                      onSend={handleAgentSend}
                      onAttachmentUpload={handleAttachmentUpload}
                      showUsage
                      {...requestQueue}
                      status={
                        <AgentChatStatusBar
                          threadId={threadId}
                          onReset={() => setThreadId(uuid())}
                          keptContent="Your template isn’t changed."
                          testId="pdf-editor-agent"
                        />
                      }
                    />
                  </div>
                </Tab>
                <Tab testId={`pdf-test-history`} label={<PdfEditorLabelWrapper>File history</PdfEditorLabelWrapper>}>
                  <GeneratorStyling style={{ height: fileHistHeight }}>
                    <ButtonRight>
                      <GoabButton
                        type="secondary"
                        testId="pdf-delete-all-files"
                        size="compact"
                        onClick={() => {
                          setShowDeleteConfirmation(true);
                        }}
                        disabled={pdfList === null || pdfList?.length === 0}
                      >
                        Delete all files
                      </GoabButton>
                    </ButtonRight>
                    <section className="scroll-bar">
                      {pdfTemplate?.id && <GeneratedPdfList templateId={pdfTemplate.id} />}
                    </section>
                  </GeneratorStyling>
                </Tab>
              </Tabs>
            </GoabFormItem>
          </section>
          <EditTemplateActions>
            <hr className="styled-hr styled-hr-bottom" />
            <PdfEditActionLayout>
              <GoabButtonGroup alignment="start">
                <GoabButton
                  size="compact"
                  disabled={!isPDFUpdated(tmpTemplate, pdfTemplate) || EditorError?.testData !== null}
                  onClick={() => {
                    setCustomIndicator(true);
                    savePdfTemplate(tmpTemplate);
                  }}
                  type="primary"
                  testId="template-form-save"
                >
                  Save
                </GoabButton>
                <GoabButton
                  size="compact"
                  onClick={() => {
                    if (isPDFUpdated(tmpTemplate, pdfTemplate)) {
                      setSaveModal({ visible: true, closeEditor: false });
                    } else {
                      cancel();
                    }
                  }}
                  testId="template-form-close"
                  type="secondary"
                  disabled={backButtonDisabled()}
                >
                  Back
                </GoabButton>
              </GoabButtonGroup>
            </PdfEditActionLayout>
          </EditTemplateActions>
        </EditorLHSWrapper>
      </TemplateEditorContainerPdf>
      {/* Delete confirmation */}
      <DeleteModal
        isOpen={showDeleteConfirmation}
        title="Delete PDF file"
        content={<div>Are you sure you wish to delete all files ?</div>}
        onCancel={() => setShowDeleteConfirmation(false)}
        onDelete={() => {
          setShowDeleteConfirmation(false);
          dispatch(deletePdfFilesService(pdfTemplate.id));
        }}
      />
      <SaveFormModal
        open={saveModal.visible}
        onDontSave={() => {
          setSaveModal({ visible: false, closeEditor: true });
        }}
        onSave={() => {
          savePdfTemplate(tmpTemplate, 'no-refresh');
          setSaveModal({ visible: false, closeEditor: true });
        }}
        saveDisable={!isPDFUpdated(tmpTemplate, pdfTemplate) || EditorError?.testData !== null}
        onCancel={() => {
          setSaveModal({ visible: false, closeEditor: false });
        }}
      />
    </>
  );
};
