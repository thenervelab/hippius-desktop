//! Screen capture: screenshots and recordings of an area, a window or a whole
//! display, uploaded into the user's drive with a share link copied.
//!
//! Design and phasing: `docs/plans/2026-09-22-screen-capture.md`.

pub mod activation;
pub mod allowance;
pub mod area_pick;
pub mod bar;
pub mod bubble_controls;
pub mod camera;
pub mod camera_access;
pub mod camera_provider;
pub mod camera_report;
pub mod commands;
pub mod deliver;
pub mod desktop_shortcut;
pub mod destination;
pub mod device_watch;
pub mod drag_out;
pub mod editor;
#[cfg(target_os = "linux")]
mod focus_watch_gtk;
pub mod frozen_shot;
pub mod geometry;
pub mod held_recordings;
pub mod instant;
pub mod kept_failed;
pub mod linux_portal;
pub mod linux_x11;
pub mod live_controls;
pub mod main_window_protection;
pub mod mic_meter;
pub mod naming;
pub mod overlay_panel;
pub mod own_windows;
pub mod permission_flow;
pub mod permissions;
pub mod pill_hover;
pub mod poster;
pub mod preview;
pub mod privacy;
pub mod recorder_child;
pub mod recording;
pub mod recording_allowance;
pub mod recording_length;
pub mod rollout;
pub mod screencast_token;
pub mod screenshot;
pub mod session;
pub mod setup;
pub mod share;
pub mod shortcut;
pub mod shortcut_portal;
pub mod support;
pub mod targets;
pub mod thumbnail;
pub mod tray_recording_menu;
pub mod tray_status;
pub mod watermark;
pub mod webview_media;
#[cfg(target_os = "linux")]
mod webview_media_gtk;
