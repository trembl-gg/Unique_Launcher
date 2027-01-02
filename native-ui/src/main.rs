use iced::widget::{button, column, container, responsive, row, scrollable, text, Space};
use iced::{alignment, Color, Element, Length, Theme};

fn main() -> iced::Result {
    iced::application("UNIQUE Launcher - native UI pilot", update, view)
        .theme(|_| Theme::Dracula)
        .window_size((1180.0, 760.0))
        .run_with(|| (App::default(), iced::Task::none()))
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ClientKind {
    Java,
    Horizon,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct BuildFixture {
    id: &'static str,
    name: &'static str,
    version: &'static str,
    loader: &'static str,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Message {
    SelectBuild(&'static str),
    SelectClient(ClientKind),
    SelectSection(Section),
    LaunchPreview,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Section {
    Library,
    Java,
    Settings,
}

struct App {
    selected_build: &'static str,
    client: ClientKind,
    section: Section,
    launch_notice: bool,
}

const BUILDS: [BuildFixture; 3] = [
    BuildFixture { id: "skyblocker", name: "Skyblocker Modpack", version: "26.3", loader: "Fabric" },
    BuildFixture { id: "vanilla", name: "Vanilla 26.3", version: "26.3", loader: "Vanilla" },
    BuildFixture { id: "sodium", name: "Sodium+ Performance Pack", version: "26.3", loader: "Fabric" },
];

impl Default for App {
    fn default() -> Self {
        Self { selected_build: "skyblocker", client: ClientKind::Java, section: Section::Library, launch_notice: false }
    }
}

impl App {
    fn selected(&self) -> &'static BuildFixture {
        BUILDS.iter().find(|build| build.id == self.selected_build).unwrap_or(&BUILDS[0])
    }
}

fn update(app: &mut App, message: Message) {
    match message {
        Message::SelectBuild(id) => { app.selected_build = id; app.launch_notice = false; }
        Message::SelectClient(client) => app.client = client,
        Message::SelectSection(section) => app.section = section,
        Message::LaunchPreview => app.launch_notice = true,
    }
}

fn view(app: &App) -> Element<'_, Message> {
    responsive(move |size| view_at_width(app, size.width)).into()
}

fn view_at_width(app: &App, width: f32) -> Element<'_, Message> {
    let compact = use_compact_nav(width);
    let nav_width = if compact { 128.0 } else { 230.0 };
    let nav = column![
        text(if compact { "UL" } else { "UNIQUE" }).size(25),
        if compact { text("") } else { text("LAUNCHER").size(12) },
        Space::with_height(Length::Fixed(32.0)),
        nav_button(if compact { "Builds" } else { "My builds" }, Section::Library, app.section),
        nav_button(if compact { "Client" } else { "Java / Rust" }, Section::Java, app.section),
        nav_button(if compact { "Settings" } else { "Settings" }, Section::Settings, app.section),
        Space::with_height(Length::Fill),
        if compact { text("") } else { text("Experimental native UI").size(11) },
    ].spacing(12).padding(if compact { 12 } else { 22 }).width(Length::Fixed(nav_width));

    let content: Element<'_, Message> = match app.section {
        Section::Library => library_view(app),
        Section::Java => client_view(app),
        Section::Settings => container(column![
            text("Settings").size(30),
            text("This pilot only reads immutable local fixture data."),
        ].spacing(12)).padding(28).width(Length::Fill).into(),
    };

    row![
        container(nav).style(|_| container::Style {
            background: Some(Color::from_rgb8(27, 27, 39).into()),
            ..Default::default()
        }),
        content,
    ].height(Length::Fill).into()
}

fn use_compact_nav(width: f32) -> bool {
    width < 900.0
}

fn nav_button(label: &'static str, target: Section, active: Section) -> Element<'static, Message> {
    button(text(label).size(15))
        .on_press(Message::SelectSection(target))
        .padding([12, 14])
        .width(Length::Fill)
        .style(if target == active { button::primary } else { button::secondary })
        .into()
}

fn library_view(app: &App) -> Element<'_, Message> {
    let selected = app.selected();
    let header = row![
        column![
            text("\u{41c}\u{43e}\u{438} \u{441}\u{431}\u{43e}\u{440}\u{43a}\u{438}").size(30),
            text("\u{41d}\u{430}\u{442}\u{438}\u{432}\u{43d}\u{44b}\u{439} UI-\u{43f}\u{438}\u{43b}\u{43e}\u{442} \u{b7} \u{442}\u{43e}\u{43b}\u{44c}\u{43a}\u{43e} \u{43b}\u{43e}\u{43a}\u{430}\u{43b}\u{44c}\u{43d}\u{44b}\u{435} fixture-\u{434}\u{430}\u{43d}\u{43d}\u{44b}\u{435}").size(14)
        ].spacing(5),
        Space::with_width(Length::Fill),
        client_chip(app.client),
    ].align_y(alignment::Vertical::Center);

    let cards = BUILDS.iter().fold(column![].spacing(12), |list, build| {
        let is_selected = build.id == app.selected_build;
        let card = row![
            column![
                text(build.name).size(18),
                text(format!("Minecraft {} \u{b7} {}", build.version, build.loader)).size(13)
            ].spacing(6),
            Space::with_width(Length::Fill),
            text(if is_selected { "\u{412}\u{44b}\u{431}\u{440}\u{430}\u{43d}\u{43e}" } else { "\u{41e}\u{442}\u{43a}\u{440}\u{44b}\u{442}\u{44c}" }).size(13),
        ].align_y(alignment::Vertical::Center);
        list.push(button(card).on_press(Message::SelectBuild(build.id)).padding([17, 20]).width(Length::Fill)
            .style(if is_selected { button::primary } else { button::secondary }))
    });

    let launch = column![
        row![
            column![
                text(selected.name).size(17),
                text(format!("{} \u{b7} {}", selected.version, selected.loader)).size(13)
            ].spacing(5),
            Space::with_width(Length::Fill),
            button(text("\u{417}\u{430}\u{43f}\u{443}\u{441}\u{43a} \u{b7} \u{434}\u{435}\u{43c}\u{43e}\u{43d}\u{441}\u{442}\u{440}\u{430}\u{446}\u{438}\u{44f}").size(15))
                .on_press(Message::LaunchPreview).padding([13, 20])
        ].align_y(alignment::Vertical::Center),
        if app.launch_notice {
            text("\u{42d}\u{442}\u{43e} fixture-\u{43a}\u{43d}\u{43e}\u{43f}\u{43a}\u{430}: \u{438}\u{433}\u{440}\u{430}, \u{43f}\u{440}\u{43e}\u{444}\u{438}\u{43b}\u{438} \u{438} \u{43d}\u{430}\u{441}\u{442}\u{440}\u{43e}\u{439}\u{43a}\u{438} \u{43d}\u{435} \u{437}\u{430}\u{442}\u{440}\u{430}\u{433}\u{438}\u{432}\u{430}\u{44e}\u{442}\u{441}\u{44f}.").size(12)
        } else { text("").size(12) },
    ].spacing(12).padding(18);

    container(scrollable(column![
        header,
        text("\u{411}\u{438}\u{431}\u{43b}\u{438}\u{43e}\u{442}\u{435}\u{43a}\u{430}").size(18),
        cards,
        launch
    ].spacing(20).padding(30)))
        .width(Length::Fill).height(Length::Fill)
        .style(|_| container::Style {
            background: Some(Color::from_rgb8(18, 18, 27).into()),
            ..Default::default()
        })
        .into()
}

fn client_chip(client: ClientKind) -> Element<'static, Message> {
    row![
        button(text(if client == ClientKind::Java { "Java \u{2713}" } else { "Java" }))
            .on_press(Message::SelectClient(ClientKind::Java)).padding([9, 14])
            .style(if client == ClientKind::Java { button::primary } else { button::secondary }),
        button(text(if client == ClientKind::Horizon { "Rust / Horizon \u{2713}" } else { "Rust / Horizon" }))
            .on_press(Message::SelectClient(ClientKind::Horizon)).padding([9, 14])
            .style(if client == ClientKind::Horizon { button::primary } else { button::secondary }),
    ].spacing(8).into()
}

fn client_view(app: &App) -> Element<'_, Message> {
    let client_name = match app.client {
        ClientKind::Java => "Java",
        ClientKind::Horizon => "Rust / Horizon",
    };
    container(column![
        text("Launch client").size(30),
        text("This selection is local and demonstrational. It does not change real configuration.").size(14),
        client_chip(app.client),
        text(format!("Selected client: {client_name}")).size(17),
        text("Builds and client choices in this pilot are immutable fixtures.").size(13),
    ].spacing(20).padding(30))
        .width(Length::Fill).height(Length::Fill)
        .style(|_| container::Style {
            background: Some(Color::from_rgb8(18, 18, 27).into()),
            ..Default::default()
        })
        .into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixture_ids_are_unique_and_selection_is_valid() {
        let mut ids = BUILDS.iter().map(|item| item.id).collect::<Vec<_>>();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), BUILDS.len());
        assert!(BUILDS.iter().any(|item| item.id == App::default().selected_build));
    }

    #[test]
    fn changing_build_and_client_only_changes_ephemeral_ui_state() {
        let mut app = App::default();
        update(&mut app, Message::SelectBuild("sodium"));
        update(&mut app, Message::SelectClient(ClientKind::Horizon));
        assert_eq!(app.selected().id, "sodium");
        assert_eq!(app.client, ClientKind::Horizon);
        assert!(!app.launch_notice);
        update(&mut app, Message::LaunchPreview);
        assert!(app.launch_notice);
    }

    #[test]
    fn fixture_data_is_not_mutated_by_ui_state() {
        let before = BUILDS;
        let mut app = App::default();
        update(&mut app, Message::SelectBuild("vanilla"));
        assert_eq!(before, BUILDS);
    }

    #[test]
    fn navigation_switches_to_compact_layout_at_narrow_widths() {
        assert!(use_compact_nav(780.0));
        assert!(use_compact_nav(899.0));
        assert!(!use_compact_nav(900.0));
        assert!(!use_compact_nav(1440.0));
    }
}
