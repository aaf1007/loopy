import type { PermissionResponse } from "expo-camera";
import type { ImagePickerResult } from "expo-image-picker";
import { act, useImperativeHandle, type ReactNode, type Ref } from "react";
import type { PressableProps } from "react-native";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import type { ComposerMediaSource, DraftComposerAttachment } from "../../lib/composerImages";

type CameraProps = {
  facing: string;
  onCameraReady: () => void;
  onMountError: (error: { message: string }) => void;
  onLayout: (event: { nativeEvent: { layout: { width: number; height: number } } }) => void;
};

const device = vi.hoisted(() => ({
  focused: true,
  permission: vi.fn<() => Promise<unknown>>(),
  requestPermission: vi.fn<() => Promise<unknown>>(),
  takePicture: vi.fn<(options: unknown) => Promise<unknown>>(),
  manipulate: vi.fn(),
  openLibrary: vi.fn(),
  openSettings: vi.fn(),
  alert: vi.fn(),
  deleted: [] as string[],
  camera: null as unknown,
  draft: [] as unknown[],
}));

vi.mock("react-native", () => ({
  Dimensions: { get: () => ({ width: 400, height: 800 }) },
  Linking: { openSettings: device.openSettings },
  Platform: { OS: process.env["T3_MOBILE_TEST_PLATFORM"] ?? "ios" },
  Pressable: (props: PressableProps) => (
    <button
      aria-label={props.accessibilityLabel}
      disabled={props.disabled ?? false}
      onClick={(event) => props.onPress?.(event as never)}
    >
      {props.children as ReactNode}
    </button>
  ),
  StyleSheet: { absoluteFill: {} },
  View: (props: { children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardController: { dismiss: async () => {} },
}));
vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => device.focused,
  useRoute: () => ({ name: "Thread" }),
}));
vi.mock("expo-camera", () => ({
  Camera: {
    getCameraPermissionsAsync: device.permission,
    requestCameraPermissionsAsync: device.requestPermission,
  },
  CameraView: ({ ref, ...props }: CameraProps & { ref: Ref<unknown> }) => {
    useImperativeHandle(ref, () => ({ takePictureAsync: device.takePicture }));
    device.camera = props;
    return (
      <video
        data-facing={props.facing}
        ref={(view) => {
          if (view) props.onLayout({ nativeEvent: { layout: { width: 400, height: 376 } } });
        }}
      />
    );
  },
}));
vi.mock("expo-image-picker", () => ({ launchImageLibraryAsync: device.openLibrary }));
vi.mock("expo-image-manipulator", () => ({
  SaveFormat: { JPEG: "jpeg" },
  ImageManipulator: { manipulate: device.manipulate },
}));
vi.mock("expo-file-system", () => {
  class File {
    readonly uri: string;
    readonly exists = true;
    readonly size = 3;
    constructor(root: string | { uri: string }, name?: string) {
      this.uri = typeof root === "string" ? root : `${root.uri}/${name}`;
    }
    async copy() {}
    async base64() {
      return "YWJj";
    }
    delete() {
      device.deleted.push(this.uri);
    }
  }
  class Directory {
    readonly uri = "file:///documents/attachments";
    create() {}
  }
  return { Directory, File, FileMode: {}, Paths: { document: { uri: "file:///documents" } } };
});
vi.mock("../../lib/uuid", () => ({ uuidv4: () => "uuid" }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Dialog", () => ({ alert: device.alert }));
vi.mock("../../components/ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1 }),
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: (props: {
    actions: ReadonlyArray<{ id: string; title: string }>;
    onPressAction: (event: { nativeEvent: { event: string } }) => void;
  }) =>
    props.actions.map(({ id, title }) => (
      <button key={id} onClick={() => props.onPressAction({ nativeEvent: { event: id } })}>
        {title}
      </button>
    )),
}));
vi.mock("../../components/ui/WindowOverlay", () => ({
  WindowOverlay: (props: {
    background: ReactNode;
    children: ReactNode;
    onRequestClose: () => void;
  }) => (
    <dialog open>
      {props.background}
      {props.children}
      <button onClick={props.onRequestClose}>System back</button>
    </dialog>
  ),
}));
vi.mock("../../state/use-composer-drafts", () => ({
  appendComposerDraftAttachments: (_key: string, attachments: ReadonlyArray<unknown>) => {
    device.draft.push(...attachments);
    return 0;
  },
  captureComposerDraftInsertion: () => ({ text: "", start: 0, end: 0 }),
  countComposerDraftAttachmentsAfterSelection: () => 0,
  getComposerDraftSnapshot: () => ({ text: "", attachments: [] }),
  releaseUnusedComposerAttachmentFiles: async () => {},
}));

import { pickQuestionAttachments } from "../../state/question-attachment-preparation";
import { useComposerAttachmentActions } from "../../state/use-composer-attachment-actions";
import { ComposerAttachmentButton } from "./ComposerAttachmentButton";

// The build fixes `Platform.OS`; T3_MOBILE_TEST_PLATFORM=android tests the other platform.
const isAndroid = process.env["T3_MOBILE_TEST_PLATFORM"] === "android";
const saved = { uri: "file:///cache/Camera/capture.jpg", width: 1200, height: 900 };
const release = vi.fn();
const sensorFrame = (width: number, height: number) => ({ width, height, release });
// Expo saves a cropped file on iOS. CameraX hands over the whole frame, which the app crops itself.
const picture = isAndroid ? sensorFrame(3000, 4000) : saved;
const edit = {
  crop: vi.fn(),
  resize: vi.fn(),
  renderAsync: async () => ({ saveAsync: async () => saved, release }),
  release,
};
const camera = () => device.camera as CameraProps;

async function mount(render: () => ReactNode) {
  const element = document.createElement("div");
  const root = createRoot(element);
  const show = () => act(async () => root.render(render()));
  await show();
  const button = (name: string) =>
    [...element.querySelectorAll("button")].find(
      (candidate) => (candidate.ariaLabel ?? candidate.textContent) === name,
    );
  let mounted = true;
  const unmount = async () => {
    if (mounted) await act(async () => root.unmount());
    mounted = false;
  };
  return {
    button,
    buttons: () => [...element.querySelectorAll("button")].map(({ textContent }) => textContent),
    facing: () => element.querySelector("video")?.dataset["facing"],
    press: (name: string) => act(async () => button(name)!.click()),
    /** The open camera's shutter. The menu entry of the same name comes after it. */
    shutter: () =>
      element.querySelector<HTMLButtonElement>("dialog button[aria-label='Take Photo']"),
    show,
    unmount,
    [Symbol.asyncDispose]: unmount,
  };
}

/** Opens the camera from the menu and records how the request ends. */
async function openCamera() {
  const outcome = vi.fn<(result: ImagePickerResult | null | Error) => void>();
  let disabled = false;
  let hidden = false;
  const onPickMedia = async (source: ComposerMediaSource) => {
    if (source !== "library") await source.takePhoto().then(outcome, outcome);
  };
  const screen = await mount(() => (
    <ComposerAttachmentButton disabled={disabled} hidden={hidden} onPickMedia={onPickMedia} />
  ));
  await screen.press("Take Photo");
  return {
    ...screen,
    outcome,
    disable: () => {
      disabled = true;
      return screen.show();
    },
    hide: () => {
      hidden = true;
      return screen.show();
    },
    shoot: async () => {
      await act(async () => camera().onCameraReady());
      await act(async () => screen.shutter()!.click());
    },
  };
}

type OpenCamera = Awaited<ReturnType<typeof openCamera>>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  Object.assign(device, { focused: true, deleted: [], camera: null, draft: [] });
  device.permission.mockResolvedValue({ granted: true, canAskAgain: true });
  device.takePicture.mockResolvedValue(picture);
  device.manipulate.mockReturnValue(edit);
});

const append = (attachments: ReadonlyArray<DraftComposerAttachment>) => {
  device.draft.push(...attachments);
  return 0;
};

it.each([
  {
    host: "a message",
    Host: () => {
      const { onPickDraftMedia } = useComposerAttachmentActions({
        draftKey: "draft",
        serverConfig: null,
      });
      return <ComposerAttachmentButton onPickMedia={onPickDraftMedia} />;
    },
  },
  {
    host: "a question's answer",
    Host: () => (
      <ComposerAttachmentButton
        onPickMedia={async (kind) => {
          await pickQuestionAttachments({ key: "draft", kind, isActive: () => true, append });
        }}
      />
    ),
  },
])("attaches the photo to $host", async ({ Host }) => {
  await using screen = await mount(() => <Host />);
  await screen.press("Take Photo");
  expect(screen.shutter()!.disabled).toBe(true);
  await act(async () => camera().onCameraReady());
  await act(async () => screen.shutter()!.click());

  await vi.waitFor(() => expect(device.draft).toHaveLength(1));
  expect(device.draft).toEqual([
    expect.objectContaining({ type: "image", name: "photo.jpg", mimeType: "image/jpeg" }),
  ]);
  expect(screen.facing()).toBeUndefined();
  expect(device.openLibrary).not.toHaveBeenCalled();
});

it.each([
  { when: "refused just now", known: { granted: false, canAskAgain: true }, asked: 1 },
  { when: "refused earlier", known: { granted: false, canAskAgain: false }, asked: 0 },
] satisfies Array<{
  when: string;
  known: Partial<PermissionResponse>;
  asked: number;
}>)("offers Settings when the camera was $when", async ({ known, asked }) => {
  device.permission.mockResolvedValue(known);
  // Android reports a first refusal as one it may ask about again.
  device.requestPermission.mockResolvedValue({ granted: false, canAskAgain: true });
  await using screen = await openCamera();

  expect(device.requestPermission).toHaveBeenCalledTimes(asked);
  expect(screen.outcome.mock.calls).toEqual([[null]]);
  expect(screen.facing()).toBeUndefined();
  const [title, , buttons] = device.alert.mock.lastCall!;
  expect(title).toBe("Camera access needed");
  buttons.find((button: { text: string }) => button.text === "Open Settings").onPress();
  expect(device.openSettings).toHaveBeenCalledOnce();
});

it("tries the front camera when the back one fails, then reports the failure", async () => {
  await using screen = await openCamera();
  expect(screen.facing()).toBe("back");
  await act(async () => camera().onMountError({ message: "no back camera" }));
  expect(screen.facing()).toBe("front");
  expect(screen.outcome).not.toHaveBeenCalled();

  await act(async () => camera().onMountError({ message: "no front camera" }));
  expect(screen.outcome.mock.calls).toEqual([[{ message: "no front camera" }]]);
  expect(screen.facing()).toBeUndefined();
});

it("gives up on a camera that never starts", async () => {
  vi.useFakeTimers();
  try {
    await using screen = await openCamera();
    await act(async () => vi.advanceTimersByTime(15_000));
    expect(screen.outcome.mock.calls).toEqual([[expect.any(Error)]]);
    expect(screen.facing()).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  { exit: "Cancel", leave: (screen: OpenCamera) => screen.press("Cancel") },
  { exit: "the system back gesture", leave: (screen: OpenCamera) => screen.press("System back") },
  {
    exit: "leaving the screen",
    leave: (screen: OpenCamera) => {
      device.focused = false;
      return screen.show();
    },
  },
  { exit: "hiding the message box", leave: (screen: OpenCamera) => screen.hide() },
  { exit: "losing the message box", leave: (screen: OpenCamera) => screen.unmount() },
])("ends the request on $exit and deletes a photo that arrives late", async ({ leave }) => {
  const taking = Promise.withResolvers<unknown>();
  device.takePicture.mockReturnValue(taking.promise);
  await using screen = await openCamera();
  await screen.shoot();
  expect(screen.outcome).not.toHaveBeenCalled();

  await leave(screen);
  expect(screen.outcome.mock.calls).toEqual([[null]]);
  expect(screen.facing()).toBeUndefined();

  await act(async () => taking.resolve(picture));
  await vi.waitFor(() => expect(device.deleted).toEqual([saved.uri]));
  expect(screen.outcome).toHaveBeenCalledOnce();
});

it("keeps an open camera when its button is disabled, without offering a second one", async () => {
  await using screen = await openCamera();
  await screen.disable();
  expect(screen.buttons()).not.toContain("Photo Library");
  await screen.shoot();
  await vi.waitFor(() =>
    expect(screen.outcome).toHaveBeenCalledWith(expect.objectContaining({ canceled: false })),
  );
});

it.runIf(isAndroid).each([
  {
    held: "upright",
    frame: sensorFrame(3000, 4000),
    crop: { originX: 0, originY: 590, width: 3000, height: 2820 },
    size: { width: 2000, height: 1880 },
  },
  // CameraX turns the photo with the phone even when the screen is locked upright.
  {
    held: "sideways",
    frame: sensorFrame(4000, 3000),
    crop: { originX: 590, originY: 0, width: 2820, height: 3000 },
    size: { width: 1880, height: 2000 },
  },
])("crops an Android photo taken $held to the preview", async ({ frame, crop, size }) => {
  device.takePicture.mockResolvedValue(frame);
  await using screen = await openCamera();
  await screen.shoot();

  await vi.waitFor(() => expect(screen.outcome).toHaveBeenCalledOnce());
  expect(edit.crop).toHaveBeenCalledWith(crop);
  expect(edit.resize).toHaveBeenCalledWith(size);
  expect(release).toHaveBeenCalledTimes(3);
});
