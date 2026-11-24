import React, { FunctionComponent, useState, useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { GoabButton, GoabContainer, GoabGrid, GoabIcon, GoabPagination, GoabTable } from '@abgov/react-components';
import type { GoabPaginationOnChangeDetail } from '@abgov/ui-components-common';
import { GoAContextMenuIcon } from '@components/ContextMenu';
import { NotificationTypeModalForm } from '../addEditNotification/addEditNotification';
import { EventModalForm } from './editEvent';
import { IndicatorWithDelay } from '@components/Indicator';
import * as handlebars from 'handlebars';
import { DeleteModal } from '@components/DeleteModal';
import { generateMessage } from '@lib/handlebarHelper';
import { getTemplateBody } from '@core-services/notification-shared';
import { checkForProhibitedTags } from '@lib/EmailTemplateValidator';
import { ResizableSplitPane } from '@core-services/app-common';
import { ReactComponent as Mail } from '@assets/icons/mail.svg';
import { ReactComponent as Slack } from '@assets/icons/slack.svg';
import { ReactComponent as Chat } from '@assets/icons/chat.svg';
import {
  UpdateNotificationTypeService,
  DeleteNotificationTypeService,
  FetchNotificationConfigurationService,
  FetchCoreNotificationTypesService,
} from '@store/notification/actions';
import { NotificationItem, baseTemplate, Template, EventItem } from '@store/notification/models';
import { RootState } from '@store/index';

import { TemplateEditor } from '../previewEditor/TemplateEditor';
import { PreviewTemplate } from '../previewEditor/PreviewTemplate';
import { dynamicGeneratePayload } from '@lib/dynamicPlaceHolder';
import { convertToSuggestion } from '@lib/autoComplete';
import { useDebounce } from '@lib/useDebounce';
import { subscriberAppUrlSelector } from '../selectors';
import { fetchKeycloakServiceRoles } from '@store/access/actions';
import { tenantRolesAndClients } from '@store/sharedSelectors/roles';
import {
  Buttons,
  NotificationBorder,
  EventBorder,
  EventButtonWrapper,
  MaxHeight,
  NotificationStyles,
  DescriptionText,
  PreviewTemplateContainer,
  NotificationTemplateEditorContainer,
  Modal,
  BodyGlobalStyles,
  ModalContent,
  Anchor,
  ChannelStatus,
  ChannelStatusRow,
  EmptyRecipients,
  EventCard,
  EventCardActions,
  EventCardGrid,
  EventCardHeader,
  RecipientsTableFooter,
} from '../styled-components';
import { FetchRealmRoles } from '@store/tenant/actions';
import {
  NotificationTypeDetail,
  NotificationTypeEventsSection,
  NotificationTypeRecipientsSection,
  NotificationTypeSummary,
} from './notificationTypeDetail';
import { NotificationTypesList } from './notificationTypesList';
import { DeleteSubscription, GetTypeSubscriptions } from '@store/subscription/actions';
import type { Subscriber } from '@store/subscription/models';
import { SubscribeModal } from '../subscription/subscribeModal';

const emptyNotificationType: NotificationItem = {
  name: '',
  description: '',
  events: [],
  subscriberRoles: [],
  // TODO: This is hardcoded to email for now. Needs to be updated after additional channels are supported in the UI.
  channels: [],
  sortedChannels: [],
  id: null,
  publicSubscribe: false,
  customized: false,
  address: null,
};

const emptyEvent: EventItem = {
  name: '',
  namespace: '',
  templates: baseTemplate,
  customized: false,
};

interface ParentCompProps {
  activeEdit?: boolean;
  activateEdit?: (boolean) => void;
}

export const NotificationTypes: FunctionComponent<ParentCompProps> = ({ activeEdit, activateEdit }) => {
  const [editType, setEditType] = useState(false);
  const [selectedType, setSelectedType] = useState(emptyNotificationType);
  const [editEventOpen, setEditEventOpen] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [editEvent, setEditEvent] = useState(null);
  const [showDeleteConfirmation, setShowDeleteConfirmation] = useState(false);
  const [showEventDeleteConfirmation, setShowEventDeleteConfirmation] = useState(false);
  const [coreEvent, setCoreEvent] = useState(false);
  const [showTemplateForm, setShowTemplateForm] = useState(false);
  const [previewVisible, setPreviewVisible] = useState(true);
  const [splitResetKey, setSplitResetKey] = useState(0);
  const [searchTerm, setSearchTerm] = useState('');
  const [showSubscribeModal, setShowSubscribeModal] = useState(false);
  const [selectedSubscription, setSelectedSubscription] = useState<Subscriber>(null);
  const [showSubscriptionDeleteConfirmation, setShowSubscriptionDeleteConfirmation] = useState(false);
  const [recipientsPage, setRecipientsPage] = useState(1);
  const { typeId } = useParams<{ typeId: string }>();
  const navigate = useNavigate();
  const templateDefaultError = {
    subject: '',
    title: '',
    subtitle: '',
    body: '',
  };
  const [templateEditErrors, setTemplateEditErrors] = useState(templateDefaultError);
  const TEMPLATE_RENDER_DEBOUNCE_TIMER = 500; // ms
  const XSS_CHECK_RENDER_DEBOUNCE_TIMER = 2000; //ms
  const syntaxErrorMessage = 'Cannot render the code, please fix the syntax error in the input field';
  const notification = useSelector((state: RootState) => state.notification);
  const coreNotification = useSelector((state: RootState) => state.notification.core);
  const [isNew, setIsNew] = useState(false);
  const [subject, setSubject] = useState('');
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [body, setBody] = useState('');
  const [templates, setTemplates] = useState<Template>(baseTemplate);
  const [savedTemplates, setSavedTemplates] = useState<Template>(baseTemplate);
  const debouncedRenderSubject = useDebounce(subject, TEMPLATE_RENDER_DEBOUNCE_TIMER);

  const debouncedRenderBody = useDebounce(body, TEMPLATE_RENDER_DEBOUNCE_TIMER);
  const debouncedXssCheckRenderSubject = useDebounce(subject, XSS_CHECK_RENDER_DEBOUNCE_TIMER);

  const debouncedXssCheckRenderBody = useDebounce(body, XSS_CHECK_RENDER_DEBOUNCE_TIMER);

  const [subjectPreview, setSubjectPreview] = useState('');
  const [bodyPreview, setBodyPreview] = useState('');
  const [currentChannel, setCurrentChannel] = useState('email');

  const [errors, setErrors] = useState<Record<string, string>>({});
  const dispatch = useDispatch();
  const tenant = useSelector((state: RootState) => ({ name: state.tenant?.name, realm: state.session.realm }));
  const eventDefinitions = useSelector((state: RootState) => state.event.definitions);
  const eventDef = eventDefinitions[`${selectedEvent?.namespace}:${selectedEvent?.name}`];

  const subscriberAppUrl = useSelector(subscriberAppUrlSelector);
  const htmlPayload = dynamicGeneratePayload(tenant, eventDef, subscriberAppUrl, title, subtitle);
  const serviceName = `${selectedEvent?.namespace}:${selectedEvent?.name}`;
  const contact = useSelector((state: RootState) => state.notification.supportContact);
  const tenantClientsRoles = useSelector(tenantRolesAndClients);
  const subscribers = useSelector((state: RootState) => state.subscription.subscribers);
  const typeSubscriptionSearch = useSelector((state: RootState) => state.subscription.typeSubscriptionSearch);
  const notificationTypeListViewEnabled = useSelector(
    (state: RootState) => state.config.featureFlags?.NotificationTypeListView === true,
  );

  const getEventSuggestion = () => {
    if (eventDef) {
      return convertToSuggestion(eventDef, selectedType?.address !== null || selectedType?.address?.length > 0);
    }
    return [];
  };

  const indicator = useSelector((state: RootState) => {
    return state.session.indicator;
  });

  const channelNames = { email: 'Email', bot: 'Bot', sms: 'SMS' };
  const channelIcons = {
    email: <Mail style={{ color: '#666666' }} />,
    sms: <Chat style={{ color: '#666666' }} />,
    bot: <Slack style={{ color: '#666666' }} />,
  };
  useEffect(() => {
    document.body.style.overflow = 'auto';
  }, []);

  useEffect(() => {
    if (showTemplateForm) {
      setPreviewVisible(true);
      setSplitResetKey((current) => current + 1);
    }
  }, [showTemplateForm]);

  useEffect(() => {
    // if an event is selected for editing
    if (selectedEvent) {
      setTemplates(selectedEvent?.templates);
      setSavedTemplates(JSON.parse(JSON.stringify(selectedEvent?.templates)));

      // try to render preview of subject and body.
      // Will only load if the subject and body is a valid handlebar template
      const template = selectedEvent?.templates[currentChannel];

      try {
        setSubjectPreview('');
        const combinedPreview = template?.body
          ? ('<style>' + template?.additionalStyles + '</style>').concat(template?.body)
          : template?.body;
        htmlPayload.title = template.title ? template.title : '';
        htmlPayload.subtitle = template.subtitle ? template.subtitle : '';
        const bodyPreview = generateMessage(getTemplateBody(combinedPreview, currentChannel, htmlPayload), htmlPayload);
        setBodyPreview(bodyPreview);
        setTemplateEditErrors({
          ...templateEditErrors,
          body: '',
        });
      } catch {
        setTemplateEditErrors({
          ...templateEditErrors,
          body: syntaxErrorMessage,
        });
      }
      try {
        setSubjectPreview(generateMessage(template?.subject, htmlPayload));
        setTemplateEditErrors({
          ...templateEditErrors,
          subject: '',
        });
      } catch {
        setTemplateEditErrors({
          ...templateEditErrors,
          subject: syntaxErrorMessage,
        });
      }
    }
  }, [selectedEvent]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    dispatch(FetchNotificationConfigurationService());
    dispatch(fetchKeycloakServiceRoles());
    dispatch(FetchRealmRoles());
  }, [dispatch]);

  useEffect(() => {
    dispatch(FetchCoreNotificationTypesService());
  }, [notification?.notificationTypes]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const selectedTypeId = typeId ? decodeURIComponent(typeId) : null;
    if (notificationTypeListViewEnabled && selectedTypeId) {
      setRecipientsPage(1);
      dispatch(GetTypeSubscriptions(selectedTypeId, {}, null));
    }
  }, [dispatch, notificationTypeListViewEnabled, typeId]);

  function reset(closeEventModal?: boolean) {
    setShowTemplateForm(false);
    setEventTemplateFormState(addNewEventTemplateContent);
    setEditType(false);
    if (closeEventModal) {
      setEditEvent(null);
      setEditEventOpen(false);
      setSelectedEvent(null);
    }
    setTemplateEditErrors(templateDefaultError);
    setSelectedType(emptyNotificationType);
    setErrors({});
  }

  useEffect(() => {
    if (activeEdit) {
      setSelectedType(emptyNotificationType);
      setEditType(true);
      activateEdit(false);
      setShowTemplateForm(false);
      setIsNew(true);
    }
  }, [activeEdit]); // eslint-disable-line react-hooks/exhaustive-deps

  function manageEvents(notificationType) {
    setSelectedType(notificationType);
    setEditEvent(notificationType);
  }

  useEffect(() => {
    renderBodyPreview(debouncedRenderBody);
  }, [debouncedRenderBody, setBodyPreview, title, subtitle]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const error = checkForProhibitedTags(debouncedXssCheckRenderBody as string);
    if (error !== '') {
      setTemplateEditErrors({
        ...templateEditErrors,
        body: error,
      });
    }
  }, [debouncedXssCheckRenderBody]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const error = checkForProhibitedTags(debouncedXssCheckRenderSubject as string);
    if (error !== '') {
      setTemplateEditErrors({
        ...templateEditErrors,
        subject: error,
      });
    }
  }, [debouncedXssCheckRenderSubject]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    renderSubjectPreview(debouncedRenderSubject);
  }, [debouncedRenderSubject, setSubjectPreview]); // eslint-disable-line react-hooks/exhaustive-deps

  const renderSubjectPreview = (value) => {
    try {
      const msg = generateMessage(value, htmlPayload);
      setSubjectPreview(msg);
      setTemplateEditErrors({
        ...templateEditErrors,
        subject: '',
      });
    } catch (e) {
      console.error('handlebar error', e);
      setTemplateEditErrors({
        ...templateEditErrors,
        subject: syntaxErrorMessage,
      });
    }
  };

  const renderBodyPreview = (value) => {
    try {
      htmlPayload.title = templates[currentChannel].title ? templates[currentChannel].title : '';
      htmlPayload.subtitle = templates[currentChannel].subtitle ? templates[currentChannel].subtitle : '';
      const msg = generateMessage(
        getTemplateBody(templates[currentChannel]?.body, currentChannel, htmlPayload),
        htmlPayload,
      );
      setBodyPreview(msg);
      setTemplateEditErrors({
        ...templateEditErrors,
        body: '',
      });
    } catch (e) {
      console.error('handlebar error', e);
      setTemplateEditErrors({
        ...templateEditErrors,
        body: syntaxErrorMessage,
      });
    }
  };

  const nonCoreCopiedNotifications: Record<string, NotificationItem> = Object.assign(
    {},
    notification?.notificationTypes,
  );

  if (Object.keys(coreNotification).length > 0 && notification?.notificationTypes) {
    const NotificationsIntersection = [];

    Object.keys(nonCoreCopiedNotifications).forEach((notificationType) => {
      if (Object.keys(coreNotification).includes(notificationType)) {
        NotificationsIntersection.push(notificationType);
      }
    });

    NotificationsIntersection.forEach((notificationType) => {
      delete nonCoreCopiedNotifications[notificationType];
    });
  }
  delete nonCoreCopiedNotifications.contact;
  delete nonCoreCopiedNotifications.manageSubscribe;

  const sortNotificationTypes = (items: NotificationItem[]) => [...items].sort((a, b) => (a.name < b.name ? -1 : 1));
  const matchesNotificationTypeSearch = (notificationType: NotificationItem) => {
    const normalizedSearch = searchTerm.trim().toLowerCase();
    if (!normalizedSearch) {
      return true;
    }

    return [notificationType.name, notificationType.id, notificationType.description]
      .filter((value) => !!value)
      .some((value) => `${value}`.toLowerCase().includes(normalizedSearch));
  };
  const allTenantNotificationTypes = sortNotificationTypes(Object.values(nonCoreCopiedNotifications || {}));
  const allCoreNotificationTypes = sortNotificationTypes(Object.values(coreNotification || {}));
  const tenantNotificationTypes = allTenantNotificationTypes.filter(matchesNotificationTypeSearch);
  const coreNotificationTypes = allCoreNotificationTypes.filter(matchesNotificationTypeSearch);
  const selectedConfigurationTypeId = typeId ? decodeURIComponent(typeId) : null;
  const selectedTenantNotificationTypes = allTenantNotificationTypes.filter(
    (notificationType) => notificationType.id === selectedConfigurationTypeId,
  );
  const selectedCoreNotificationTypes = allCoreNotificationTypes.filter(
    (notificationType) => notificationType.id === selectedConfigurationTypeId,
  );
  const showNotificationTypesRedesign = notificationTypeListViewEnabled;
  const detailNotificationTypes = [...selectedTenantNotificationTypes, ...selectedCoreNotificationTypes];
  const tenantNotificationTypesToDisplay = showNotificationTypesRedesign ? [] : allTenantNotificationTypes;
  const coreNotificationTypesToDisplay = showNotificationTypesRedesign ? [] : allCoreNotificationTypes;
  const showNotificationTypeList = showNotificationTypesRedesign && !selectedConfigurationTypeId;
  const showNotificationTypeDetail = showNotificationTypesRedesign && !!selectedConfigurationTypeId;
  const showNotificationTypeHeader = !showNotificationTypesRedesign || showNotificationTypeList;
  const detailNotificationType = detailNotificationTypes[0];
  const selectedTypeSubscribers =
    detailNotificationType && typeSubscriptionSearch[detailNotificationType.id]
      ? typeSubscriptionSearch[detailNotificationType.id].results
          .map((subscriberId) => subscribers[subscriberId])
          .filter((subscriber): subscriber is Subscriber => !!subscriber)
      : [];
  const recipientsPerPage = 5;
  const recipientsPageCount = Math.max(1, Math.ceil(selectedTypeSubscribers.length / recipientsPerPage));
  const currentRecipientsPage = Math.min(recipientsPage, recipientsPageCount);
  const visibleSubscribers = selectedTypeSubscribers.slice(
    (currentRecipientsPage - 1) * recipientsPerPage,
    currentRecipientsPage * recipientsPerPage,
  );
  const firstVisibleRecipient = selectedTypeSubscribers.length
    ? (currentRecipientsPage - 1) * recipientsPerPage + 1
    : 0;
  const lastVisibleRecipient = Math.min(currentRecipientsPage * recipientsPerPage, selectedTypeSubscribers.length);

  const renderTemplateStatus = (event: EventItem, channel: string) => {
    const template = event.templates?.[channel];
    const configured = !!template?.subject && !!template?.body;
    return configured
      ? `${channelNames[channel]} template configured`
      : `No ${channelNames[channel]?.toLowerCase()} template configured`;
  };

  const renderNotificationTypeEvents = (notificationType: NotificationItem, isCore = false) => (
    <NotificationTypeEventsSection
      action={
        !isCore && (
          <GoabButton
            size="compact"
            type="primary"
            leadingIcon="add"
            testId="add-event"
            onClick={() => {
              setSelectedEvent(emptyEvent);
              manageEvents(notificationType);
              setEditEventOpen(true);
            }}
          >
            Add event
          </GoabButton>
        )
      }
    >
      <EventCardGrid>
        {[...notificationType.events]
          .sort((a, b) => (a.name < b.name ? -1 : 1))
          .map((event, key) => (
            <EventCard key={`${notificationType.id}-${event.namespace}:${event.name}-${key}`}>
              <EventCardHeader>
                <span>
                  {event.namespace}:{event.name}
                </span>
                {!isCore && (
                  <GoAContextMenuIcon
                    type="trash"
                    title="Delete event"
                    onClick={() => {
                      setSelectedEvent(event);
                      setSelectedType(notificationType);
                      setShowEventDeleteConfirmation(true);
                      setCoreEvent(false);
                    }}
                    testId="delete-event"
                  />
                )}
              </EventCardHeader>
              <ChannelStatus>
                {notificationType.sortedChannels.map((channel) => (
                  <ChannelStatusRow key={`${notificationType.id}-${event.namespace}:${event.name}-${channel}`}>
                    {channelIcons[channel]}
                    <span>{renderTemplateStatus(event, channel)}</span>
                    {(!event.templates?.[channel]?.subject || !event.templates?.[channel]?.body) && (
                      <GoabIcon type="warning" size="small" theme="filled" ariaLabel="Template not configured" />
                    )}
                  </ChannelStatusRow>
                ))}
              </ChannelStatus>
              <EventCardActions>
                {isCore && event.customized && (
                  <Anchor
                    className="resetButton"
                    onClick={() => {
                      setSelectedEvent(event);
                      setSelectedType(notificationType);
                      setCoreEvent(true);
                      setShowEventDeleteConfirmation(true);
                    }}
                    data-testid="reset-button"
                  >
                    Reset
                  </Anchor>
                )}
                <Anchor
                  data-testid="edit-event"
                  className={isCore ? 'coreEditButton' : undefined}
                  onClick={() => {
                    setSelectedEvent(event);
                    setSelectedType(notificationType);
                    setEventTemplateFormState(editEventTemplateContent);
                    setShowTemplateForm(true);
                    setCoreEvent(false);
                    setCurrentChannel(notificationType.sortedChannels[0]);
                  }}
                >
                  Edit templates
                </Anchor>
              </EventCardActions>
            </EventCard>
          ))}
      </EventCardGrid>
    </NotificationTypeEventsSection>
  );

  const renderSubscribedRecipients = () => (
    <NotificationTypeRecipientsSection
      action={
        <GoabButton
          size="compact"
          type="primary"
          leadingIcon="add"
          testId="add-subscription"
          onClick={() => setShowSubscribeModal(true)}
        >
          Subscribe recipient
        </GoabButton>
      }
    >
      {selectedTypeSubscribers.length === 0 ? (
        <EmptyRecipients>No subscribed recipients found.</EmptyRecipients>
      ) : (
        <>
          <GoabTable testId="subscribed-recipients-table" width="100%">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email / Group</th>
                <th>Delivery method</th>
                <th>Description</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleSubscribers.map((subscriber) => {
                const emailChannel = subscriber.channels?.find((channel) => channel.channel === 'email');
                const displayChannel = emailChannel || subscriber.channels?.[0];
                return (
                  <tr key={subscriber.id}>
                    <td>{subscriber.addressAs || 'Unnamed'}</td>
                    <td>{displayChannel?.address}</td>
                    <td>{displayChannel?.channel || 'Email'}</td>
                    <td>{subscriber.description || ''}</td>
                    <td>
                      <GoAContextMenuIcon
                        type="trash"
                        title="Remove subscription"
                        testId={`delete-subscription-${subscriber.id}`}
                        onClick={() => {
                          setSelectedSubscription(subscriber);
                          setShowSubscriptionDeleteConfirmation(true);
                        }}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </GoabTable>
          <RecipientsTableFooter>
            <span>
              Showing {firstVisibleRecipient}-{lastVisibleRecipient} of {selectedTypeSubscribers.length} recipients
            </span>
            <GoabPagination
              itemCount={selectedTypeSubscribers.length}
              perPageCount={recipientsPerPage}
              pageNumber={currentRecipientsPage}
              testId="subscribed-recipients-pagination"
              onChange={(detail: GoabPaginationOnChangeDetail) => setRecipientsPage(detail.page)}
            />
          </RecipientsTableFooter>
        </>
      )}
    </NotificationTypeRecipientsSection>
  );

  const saveOrAddEventTemplate = () => {
    const definitionEventIndex = selectedType?.events?.findIndex(
      (def) => `${def.namespace}:${def.name}` === `${selectedEvent.namespace}:${selectedEvent.name}`,
    );
    if (definitionEventIndex > -1) {
      selectedType.events[definitionEventIndex] = {
        ...selectedEvent,
        templates: templates,
      };
    }
    if (dispatch(UpdateNotificationTypeService(selectedType))) {
      setSavedTemplates(templates);
    }
  };

  const saveAndReset = (closeEventModal?: boolean) => {
    saveOrAddEventTemplate();
    reset(closeEventModal);
  };

  const editEventTemplateContent = {
    saveOrAddActionText: 'Save all',
    cancelOrBackActionText: 'Close',
    mainTitle: 'Edit a',
  };
  const addNewEventTemplateContent = {
    saveOrAddActionText: 'Add',
    cancelOrBackActionText: 'Back',
    mainTitle: 'Add a',
  };
  const [eventTemplateFormState, setEventTemplateFormState] = useState(addNewEventTemplateContent);

  // A link to one event's templates, such as from an AI request, opens them as Edit does. The link names the template
  // as `${notificationTypeId}:${namespace}:${name}`.
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedTemplate = searchParams.get('template');
  useEffect(() => {
    if (!linkedTemplate) {
      return;
    }
    const [linkedTypeId, ...linkedEventParts] = linkedTemplate.split(':');
    const linkedType: NotificationItem =
      coreNotification?.[linkedTypeId] ?? notification?.notificationTypes?.[linkedTypeId];
    const linkedEvent = linkedType?.events?.find(
      (event) => `${event.namespace}:${event.name}` === linkedEventParts.join(':'),
    );
    if (!linkedEvent) {
      return;
    }
    setSelectedEvent(linkedEvent);
    setSelectedType(linkedType);
    setEventTemplateFormState(editEventTemplateContent);
    setShowTemplateForm(true);
    setCoreEvent(false);
    setCurrentChannel(linkedType.sortedChannels?.includes('email') ? 'email' : linkedType.sortedChannels?.[0]);
    const remaining = new URLSearchParams(searchParams);
    remaining.delete('template');
    setSearchParams(remaining, { replace: true });
  }, [linkedTemplate, coreNotification, notification?.notificationTypes]); // eslint-disable-line react-hooks/exhaustive-deps

  const validateEventTemplateFields = () => {
    try {
      handlebars.parse(body);
      handlebars.parse(subject);
      const xssTemplate = templateEditErrors?.subject !== '' || templateEditErrors?.body !== '';
      return true && !xssTemplate;
    } catch (e) {
      console.error(e);
      return false;
    }
  };

  return (
    <NotificationStyles>
      {showNotificationTypeHeader && (
        <>
          <div>
            <p>
              Notification types represent a bundled set of notifications that can be subscribed to. For example, an
              ‘Application Progress’ type could include notifications for submission of the application, processing
              started, and application processed.
            </p>
            <p>
              A subscriber has a subscription to the whole set and cannot subscribe to individual notifications in the
              set.
            </p>
          </div>
          <Buttons>
            <GoabButton
              size="compact"
              testId="add-notification"
              onClick={() => {
                setSelectedType(emptyNotificationType);
                setEditType(true);
                setIsNew(true);
                setSelectedEvent(emptyEvent);
              }}
            >
              Add notification type
            </GoabButton>
          </Buttons>
        </>
      )}
      {showNotificationTypeList && (
        <NotificationTypesList
          searchTerm={searchTerm}
          tenantNotificationTypes={tenantNotificationTypes}
          coreNotificationTypes={coreNotificationTypes}
          onSearchChange={setSearchTerm}
          onSelect={(notificationType) => navigate(`types/${encodeURIComponent(notificationType.id)}`)}
        />
      )}
      {showNotificationTypeDetail && (
        <NotificationTypeDetail onBack={() => navigate('..')}>
          {!detailNotificationType && <p>Notification type not found.</p>}
          {detailNotificationType && (
            <>
              <NotificationTypeSummary
                notificationType={detailNotificationType}
                isCore={!!selectedCoreNotificationTypes.length}
                onEdit={() => {
                  setSelectedType(detailNotificationType);
                  setEditType(true);
                  setIsNew(false);
                }}
                onDelete={() => {
                  setSelectedType(detailNotificationType);
                  setShowDeleteConfirmation(true);
                }}
              />
              {renderNotificationTypeEvents(detailNotificationType, !!selectedCoreNotificationTypes.length)}
              {!detailNotificationType.address && !detailNotificationType.addressPath && renderSubscribedRecipients()}
            </>
          )}
        </NotificationTypeDetail>
      )}
      {tenantNotificationTypesToDisplay.map((notificationType) => (
        <div className="topBottomMargin" key={`notification-list-${notificationType.id}`}>
          <GoabContainer accent="thin" type="interactive">
            <div>
              <div className="rowFlex">
                <h2 className="flex1">{notificationType.name}</h2>
                <MaxHeight height={30} className="rowFlex">
                  <NotificationBorder className=" flex">
                    <GoAContextMenuIcon
                      type="create"
                      title="Edit"
                      onClick={() => {
                        setSelectedType(notificationType);
                        setEditType(true);
                        setIsNew(false);
                      }}
                      testId="edit-notification-type"
                    />
                  </NotificationBorder>

                  <NotificationBorder className=" flex">
                    <GoAContextMenuIcon
                      type="trash"
                      title="Delete"
                      onClick={() => {
                        setSelectedType(notificationType);
                        setShowDeleteConfirmation(true);
                      }}
                      testId="delete-notification-type"
                    />
                  </NotificationBorder>
                </MaxHeight>
              </div>
              <div className="rowFlex smallFont">
                <div className="flex1">
                  <div data-testid="type-id" className="minimumLineHeight">
                    Type ID: {notificationType.id}
                  </div>
                  {notificationType?.subscriberRoles && (
                    <div data-testid="tenant-subscriber-roles">
                      Subscriber roles:{' '}
                      <b>
                        {!notificationType.publicSubscribe &&
                          notificationType?.subscriberRoles
                            .filter((value) => value !== 'anonymousRead')
                            .map(
                              (roles, ix) => roles + (notificationType.subscriberRoles.length - 1 === ix ? '' : ', '),
                            )}{' '}
                      </b>
                    </div>
                  )}
                </div>
                <div>
                  <div data-testid="tenant-public-subscription" className="minimumLineHeight">
                    Public subscription: {notificationType.publicSubscribe ? 'yes' : 'no'}
                  </div>
                  <div data-testid="tenant-self-service">
                    Self-service allowed: {notificationType.manageSubscribe ? 'yes' : 'no'}
                  </div>
                </div>
              </div>
            </div>
            <DescriptionText>{`Description: ${notificationType.description}`}</DescriptionText>
            <h2>Events:</h2>

            <GoabGrid minChildWidth="25ch" gap="s">
              {[...notificationType.events]
                .sort((a, b) => (a.name < b.name ? -1 : 1))
                .map((event, key) => (
                  <EventBorder key={`${notificationType.id}-${event.namespace}:${event.name}-${key}`}>
                    <div className="flex columnFlex gridBoxHeight">
                      <div className="rowFlex">
                        <div className="flex1">
                          {event.namespace}:{event.name}
                        </div>
                        <div className="rowFlex">
                          <MaxHeight height={34}>
                            <NotificationBorder className="smallPadding">
                              <GoAContextMenuIcon
                                type="trash"
                                title="Delete"
                                onClick={() => {
                                  setSelectedEvent(event);
                                  setSelectedType(notificationType);
                                  setShowEventDeleteConfirmation(true);
                                  setCoreEvent(false);
                                }}
                                testId="delete-event"
                              />
                            </NotificationBorder>
                          </MaxHeight>
                        </div>
                      </div>
                      <div className="marginTopAuto">
                        <div className="flex1 flex endAlign">
                          <div className="flex3 endAlign">
                            <div className="flex rowFlex">
                              {notificationType.sortedChannels.map((channel) => (
                                <div
                                  key={channel}
                                  className="nonCoreIconPadding flex1"
                                  data-testid={`tenant-${channel}-channel`}
                                >
                                  {channelIcons[channel]}
                                  {(event.templates[channel]?.subject?.length === 0 ||
                                    event.templates[channel]?.body?.length === 0) && (
                                    <div className="icon-badge" data-testid={`tenant-${channel}-channel-badge`}>
                                      !
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                          <div className="flex3 textAlignLastRight">
                            <Anchor
                              data-testid="edit-event"
                              onClick={() => {
                                setSelectedEvent(event);
                                setSelectedType(notificationType);
                                setEventTemplateFormState(editEventTemplateContent);
                                setShowTemplateForm(true);
                                setCoreEvent(false);
                                setCurrentChannel(notificationType.sortedChannels[0]);
                              }}
                            >
                              Edit
                            </Anchor>
                          </div>
                        </div>
                      </div>
                    </div>
                  </EventBorder>
                ))}

              <NotificationBorder className="padding">
                <EventButtonWrapper>
                  <GoabButton
                    size="compact"
                    type="secondary"
                    testId="add-event"
                    onClick={() => {
                      setSelectedEvent(emptyEvent);
                      manageEvents(notificationType);
                      setEditEventOpen(true);
                    }}
                  >
                    + Select an event
                  </GoabButton>
                </EventButtonWrapper>
                <div>Domain events represent key changes at a domain model level.</div>
              </NotificationBorder>
              <div></div>
            </GoabGrid>
          </GoabContainer>
        </div>
      ))}
      {!showNotificationTypesRedesign && <h2>Core notifications:</h2>}
      {coreNotificationTypesToDisplay.map((notificationType) => (
        <div className="topBottomMargin" key={`notification-list-${notificationType.id}`}>
          <GoabContainer accent="thin" type="interactive">
            <div>
              <div className="rowFlex">
                <h2 className="flex1">{notificationType.name}</h2>
              </div>
              <div className="rowFlex smallFont">
                <div className="flex1">
                  <div data-testid="type-id" className="minimumLineHeight">
                    Type ID: {notificationType.id}
                  </div>
                  {notificationType?.subscriberRoles && (
                    <div data-testid="core-subscriber-roles">
                      Subscriber roles:{' '}
                      <b>
                        {notificationType?.subscriberRoles
                          .filter((value) => value !== 'anonymousRead')
                          .map(
                            (roles, ix) => roles + (notificationType.subscriberRoles.length - 1 === ix ? '' : ', '),
                          )}{' '}
                      </b>
                    </div>
                  )}
                </div>
                <div>
                  <div data-testid="core-public-subscription" className="minimumLineHeight">
                    Public subscription: {notificationType.publicSubscribe ? 'yes' : 'no'}
                  </div>
                  <div data-testid="core-self-service">
                    Self-service allowed: {notificationType.manageSubscribe ? 'yes' : 'no'}
                  </div>
                </div>
              </div>
            </div>
            <DescriptionText>{`Description: ${notificationType.description}`}</DescriptionText>
            <h2>Events:</h2>

            <GoabGrid minChildWidth="25ch" gap={'s'}>
              {notificationType?.events?.map((event, key) => (
                <EventBorder key={`${notificationType.id}-${event.namespace}:${event.name}-${key}`}>
                  <MaxHeight height={168} style={{ width: '250px' }}>
                    <div className="flex columnFlex gridBoxHeight">
                      <div className="rowFlex">
                        <div className="flex1">
                          {event.namespace}:{event.name}
                        </div>
                      </div>
                      <div className="marginTopAuto">
                        <div className="flex1 flex endAlign">
                          <div className="flex5 endAlign">
                            <div className="flex rowFlex">
                              {notificationType.sortedChannels.map((channel) => (
                                <div
                                  key={channel}
                                  className="flex1 coreIconPadding"
                                  data-testid={`core-${channel}-channel`}
                                >
                                  {channelIcons[channel]}
                                  {(event.templates[channel]?.subject?.length === 0 ||
                                    event.templates[channel]?.body?.length === 0) && (
                                    <div className="icon-badge" data-testid={`core-${channel}-channel-badge`}>
                                      !
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                          <div className="flex4 textAlignLastRight">
                            {event.customized && (
                              <Anchor
                                className="resetButton"
                                onClick={() => {
                                  setSelectedEvent(event);
                                  setSelectedType(notificationType);
                                  setCoreEvent(true);
                                  setShowEventDeleteConfirmation(true);
                                }}
                                data-testid="reset-button"
                              >
                                Reset
                              </Anchor>
                            )}
                            <Anchor
                              data-testid="edit-event"
                              className="coreEditButton"
                              onClick={() => {
                                setSelectedEvent(event);
                                setSelectedType(notificationType);
                                setEventTemplateFormState(editEventTemplateContent);
                                setShowTemplateForm(true);
                                setCoreEvent(false);
                                setCurrentChannel(notificationType.sortedChannels[0]);
                              }}
                            >
                              Edit
                            </Anchor>
                          </div>
                        </div>
                      </div>
                    </div>
                  </MaxHeight>
                </EventBorder>
              ))}
              <div></div>
            </GoabGrid>
          </GoabContainer>
        </div>
      ))}
      {indicator && indicator.show && <IndicatorWithDelay message="Loading..." pageLock={false} />}
      {/* Delete confirmation */}

      <DeleteModal
        isOpen={showDeleteConfirmation}
        title="Delete notification type"
        content={
          <div>
            Are you sure you wish to delete <b> {selectedType?.name}</b>?
          </div>
        }
        onCancel={() => {
          setShowDeleteConfirmation(false);
          setSelectedType(emptyNotificationType);
        }}
        onDelete={() => {
          setShowDeleteConfirmation(false);
          dispatch(DeleteNotificationTypeService(selectedType));
          if (showNotificationTypeDetail) {
            navigate('..');
          }
          setSelectedType(emptyNotificationType);
        }}
      />

      {/* Event delete confirmation */}

      <DeleteModal
        isOpen={showEventDeleteConfirmation}
        title={coreEvent ? 'Reset email template' : 'Delete event'}
        content={
          coreEvent ? (
            'Delete custom email template modifications'
          ) : (
            <div>
              Are you sure you wish to delete{' '}
              <b>
                {selectedEvent?.namespace}:{selectedEvent?.name}
              </b>
              ?
            </div>
          )
        }
        onCancel={() => {
          setShowEventDeleteConfirmation(false);
          setSelectedType(emptyNotificationType);
          setCoreEvent(false);
        }}
        onDelete={() => {
          setShowEventDeleteConfirmation(false);
          const updatedEvents = selectedType.events.filter(
            (event) =>
              `${event.namespace}:${event.name}` !== `${selectedEvent.namespace}:${selectedEvent.name}` &&
              (!coreEvent || event.customized),
          );

          const newType = JSON.parse(JSON.stringify(selectedType));
          newType.events = updatedEvents;

          newType.events = newType.events.map((event) => {
            event.channels = [];
            return event;
          });
          dispatch(UpdateNotificationTypeService(newType));
          setSelectedType(emptyNotificationType);
          setCoreEvent(false);
        }}
      />

      <DeleteModal
        isOpen={showSubscriptionDeleteConfirmation}
        title="Remove subscription"
        content={
          <div>
            Are you sure you wish to remove the subscription for <b>{selectedSubscription?.addressAs}</b>?
          </div>
        }
        onCancel={() => {
          setShowSubscriptionDeleteConfirmation(false);
          setSelectedSubscription(null);
        }}
        onDelete={() => {
          setShowSubscriptionDeleteConfirmation(false);
          dispatch(
            DeleteSubscription({ data: { type: selectedConfigurationTypeId || '', data: selectedSubscription } }),
          );
          setSelectedSubscription(null);
        }}
      />

      {/* Form */}
      <NotificationTypeModalForm
        open={editType}
        initialValue={selectedType}
        isNew={isNew}
        // title={formTitle}
        tenantClients={tenantClientsRoles.tenantClients}
        realmRoles={tenantClientsRoles.realmRoles}
        onSave={(type) => {
          type.subscriberRoles = type.subscriberRoles || [];
          type.events = type.events || [];
          type.publicSubscribe = type.publicSubscribe || false;
          dispatch(UpdateNotificationTypeService(type));
          reset();
        }}
        onCancel={() => {
          reset();
        }}
      />
      {/* add an event */}
      <EventModalForm
        open={editEventOpen}
        initialValue={editEvent}
        selectedEvent={selectedEvent}
        errors={errors}
        onNext={(notifications, event) => {
          setSelectedEvent(event);
          setSelectedType(notifications);
          setShowTemplateForm(true);
        }}
        onCancel={(closeEventModal: boolean) => {
          reset(closeEventModal);
        }}
        onClickedOutside={() => {
          reset(true);
        }}
      />
      <SubscribeModal
        open={showSubscribeModal}
        initialTypeId={selectedConfigurationTypeId || undefined}
        hideNotificationType
        onCancel={() => {
          setShowSubscribeModal(false);
          if (selectedConfigurationTypeId) {
            dispatch(GetTypeSubscriptions(selectedConfigurationTypeId, {}, null));
          }
        }}
      />

      {/* Edit/Add event template for a notification */}
      <Modal open={showTemplateForm} data-testid="template-form">
        {/* Hides body overflow when the modal is up */}
        <BodyGlobalStyles hideOverflow={showTemplateForm} />
        <ModalContent>
          <NotificationTemplateEditorContainer>
            <ResizableSplitPane
              initialLeftPercent={48}
              minPaneWidth={300}
              resetKey={splitResetKey}
              rightHidden={!previewVisible}
              testId="notification-template-split"
              left={
                <TemplateEditor
                  modelOpen={showTemplateForm}
                  mainTitle={eventTemplateFormState.mainTitle}
                  templates={templates}
                  initialChannel={currentChannel}
                  validChannels={selectedType.sortedChannels}
                  serviceName={serviceName}
                  notificationTypeId={selectedType.id}
                  onSubjectChange={(value, channel) => {
                    setTemplates((prev) => {
                      const newTemplates = structuredClone(prev);
                      if (newTemplates[channel]) {
                        newTemplates[channel].subject = value;
                      } else {
                        newTemplates[channel] = { subject: value };
                      }
                      return newTemplates;
                    });
                    setSubject(value);
                  }}
                  onTitleChange={(value, channel) => {
                    setTemplates((prev) => {
                      const newTemplates = structuredClone(prev);
                      if (newTemplates[channel]) {
                        newTemplates[channel].title = value;
                      } else {
                        newTemplates[channel] = { title: value };
                      }
                      return newTemplates;
                    });
                    setTitle(value);
                  }}
                  onSubtitleChange={(value, channel) => {
                    setTemplates((prev) => {
                      const newTemplates = structuredClone(prev);
                      if (newTemplates[channel]) {
                        newTemplates[channel].subtitle = value;
                      } else {
                        newTemplates[channel] = { subtitle: value };
                      }
                      return newTemplates;
                    });
                    setSubtitle(value);
                  }}
                  onBodyChange={(value, channel) => {
                    setTemplates((prev) => {
                      const newTemplates = structuredClone(prev);
                      if (newTemplates[channel]) {
                        newTemplates[channel].body = value;
                      } else {
                        newTemplates[channel] = { body: value };
                      }
                      return newTemplates;
                    });
                    setBody(value);
                  }}
                  setPreview={(channel) => {
                    if (templates && templates[channel] && templates[channel]?.additionalStyles) {
                      const combinedPreview = ('<style>' + templates[channel]?.additionalStyles + '</style>').concat(
                        templates[channel]?.body,
                      );
                      setBodyPreview(
                        generateMessage(
                          getTemplateBody(combinedPreview, channel, { ...htmlPayload, ...{ title, subtitle } }),
                          { ...htmlPayload, ...{ title, subtitle } },
                        ),
                      );
                      setSubjectPreview(generateMessage(templates[channel]?.subject, htmlPayload));
                    } else {
                      setBodyPreview(
                        generateMessage(
                          getTemplateBody(templates[channel]?.body, channel, {
                            ...htmlPayload,
                            ...{ title, subtitle },
                          }),
                          { ...htmlPayload, ...{ title, subtitle } },
                        ),
                      );
                      setSubjectPreview(generateMessage(templates[channel]?.subject, htmlPayload));
                    }
                    setCurrentChannel(channel);
                  }}
                  errors={templateEditErrors}
                  saveCurrentTemplate={() => saveOrAddEventTemplate()}
                  resetToSavedAction={() => {
                    setTemplates(JSON.parse(JSON.stringify(savedTemplates)));
                    reset(true);
                  }}
                  saveAndReset={saveAndReset}
                  validateEventTemplateFields={() => validateEventTemplateFields()}
                  eventSuggestion={getEventSuggestion()}
                  savedTemplates={savedTemplates}
                  eventTemplateFormState={eventTemplateFormState}
                  previewVisible={previewVisible}
                  onTogglePreview={() => setPreviewVisible((visible) => !visible)}
                  onAISaved={(proposal) => {
                    setSavedTemplates((prev) => {
                      const updated = structuredClone(prev);
                      if (!updated.email) updated.email = { subject: '', body: '' };
                      if (proposal.subject !== undefined) updated.email.subject = proposal.subject;
                      if (proposal.title !== undefined) updated.email.title = proposal.title;
                      if (proposal.subtitle !== undefined) updated.email.subtitle = proposal.subtitle;
                      if (proposal.body !== undefined) updated.email.body = proposal.body;
                      return updated;
                    });
                    // Refresh Redux store so reopening the modal loads the saved data.
                    dispatch(FetchNotificationConfigurationService());
                  }}
                />
              }
              right={
                <PreviewTemplateContainer>
                  <PreviewTemplate
                    channel={channelNames[currentChannel]}
                    subjectPreviewContent={subjectPreview}
                    bodyPreviewContent={bodyPreview}
                    contactPhoneNumber={contact?.phoneNumber}
                  />
                </PreviewTemplateContainer>
              }
            />
          </NotificationTemplateEditorContainer>
        </ModalContent>
      </Modal>
    </NotificationStyles>
  );
};

export default NotificationTypes;
