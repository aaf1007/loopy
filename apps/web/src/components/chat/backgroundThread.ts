import { createContext } from "react";

/**
 * Threads under Settings or Usage, inactive tiles and side chats leave global shortcuts
 * and listeners to the foreground view.
 */
export const BackgroundThreadContext = createContext(false);

/** A thread kept mounted out of sight, under a modal or another maximized chat. */
export const HiddenThreadContext = createContext(false);

export const TiledThreadContext = createContext(false);
