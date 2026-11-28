/// <reference types="jest" />
import React from 'react';
import { fireEvent, fireEventAsync, render, screen } from '@testing-library/react-native';
import * as DocumentPicker from 'expo-document-picker';
import { workspaceRequest, workspaceWorkbookRequest } from '../../lib/eventWorkspace';
import SummitRegistrationImportScreen from '../SummitRegistrationImportScreen';

jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({ File: jest.fn(), Paths: { cache: { uri: 'file:///cache/' } } }));
jest.mock('expo-file-system/legacy', () => ({ readAsStringAsync: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View }));
jest.mock('lucide-react-native', () => ({ ArrowLeft: () => null, ExternalLink: () => null, FileSpreadsheet: () => null }));
jest.mock('../../lib/eventWorkspace', () => ({
  summitWorkbookMime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  workspaceRequest: jest.fn(),
  workspaceWorkbookRequest: jest.fn(),
}));

type ScreenProps = React.ComponentProps<typeof SummitRegistrationImportScreen>;
const route = {
  name: 'SummitRegistrationImport', key: 'summit-import',
  params: { eventId: 'summit', eventName: 'CCS Summit', timeZone: 'Asia/Manila', registrationUrl: 'https://forms.example.test' },
} as const;
const workbook = new Uint8Array([1, 2, 3]).buffer;
const preview = {
  rows: [
    { rowNumber: 2, fullName: 'New participant', category: 'Alumni', status: 'ready', notes: [], sessions: ['Opening Morning'] },
    { rowNumber: 3, fullName: 'Existing participant', category: 'Other', status: 'correction', notes: [], sessions: ['Opening Afternoon'] },
    { rowNumber: 4, fullName: 'Needs organizer help', category: 'Other', status: 'review', notes: ['email_mismatch'] },
  ],
  totals: { ready: 1, correction: 1, review: 1, skip: 0 },
  previewToken: 'preview-token', applied: 0, appliedRows: [], appliedAt: null,
};

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(workspaceRequest).mockResolvedValue({ lastImportedAt: null });
  jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValue({
    canceled: false, assets: [{
      name: 'responses.xlsx', uri: 'file:///cache/responses.xlsx', lastModified: 0,
      file: { arrayBuffer: async () => workbook } as File,
    }],
  });
});

function openImport() {
  render(<SummitRegistrationImportScreen route={route} navigation={{ goBack: jest.fn() } as unknown as ScreenProps['navigation']} />);
}

async function chooseAndPreview() {
  await fireEventAsync.press(screen.getByRole('button', { name: 'Choose Excel workbook' }));
  await fireEventAsync.press(await screen.findByRole('button', { name: 'Preview workbook' }));
}

test('previews, approves a correction, and applies the same workbook only after confirmation', async () => {
  jest.mocked(workspaceWorkbookRequest).mockResolvedValueOnce(preview)
    .mockResolvedValueOnce({ ...preview, applied: 2, appliedRows: [2, 3], appliedAt: '2026-11-28T08:00:00Z' });
  openImport();
  expect(await screen.findByText('No successful imports yet')).toBeTruthy();
  await chooseAndPreview();
  expect(await screen.findByText('The two email columns disagree.')).toBeTruthy();
  const correction = screen.getByRole('checkbox', { name: 'Approve correction for row 3' });
  fireEvent.press(correction);
  fireEvent.press(screen.getByRole('button', { name: 'Import 2 responses' }));
  expect(workspaceWorkbookRequest).toHaveBeenCalledTimes(1);
  await fireEventAsync.press(screen.getByRole('button', { name: 'Confirm import' }));

  expect(await screen.findByText('2 responses applied')).toBeTruthy();
  expect(screen.getByText('Applied · Row 3')).toBeTruthy();
  expect(screen.queryByText('No successful imports yet')).toBeNull();
  expect(workspaceWorkbookRequest).toHaveBeenNthCalledWith(1,
    '/summit/registration-import/preview?timeZone=Asia%2FManila', workbook);
  expect(workspaceWorkbookRequest).toHaveBeenNthCalledWith(2,
    '/summit/registration-import/apply?timeZone=Asia%2FManila', workbook,
    { 'X-ZapRoll-Import-Preview': 'preview-token', 'X-ZapRoll-Import-Corrections': '3' });
});

test('changing the response sheet time zone clears the old preview and requires a new one', async () => {
  jest.mocked(workspaceWorkbookRequest).mockResolvedValue(preview);
  openImport();
  await chooseAndPreview();
  expect(await screen.findByText('Preview results')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('Response sheet time zone'), 'UTC');
  expect(screen.queryByRole('button', { name: 'Import 1 response' })).toBeNull();
  await fireEventAsync.press(screen.getByRole('button', { name: 'Preview workbook' }));
  expect(await screen.findByText('Preview results')).toBeTruthy();
  expect(workspaceWorkbookRequest).toHaveBeenLastCalledWith('/summit/registration-import/preview?timeZone=UTC', workbook);
});
