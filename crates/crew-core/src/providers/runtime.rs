#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Autonomy {
    /// The provider's own reviewer lets routine actions through and asks for
    /// the risky ones. OpenCode has none: Crew lets its edits through and has
    /// its commands ask.
    Auto,
    Full,
}

impl Autonomy {
    /// A stored or given autonomy. Anything but full is auto: `ask` and
    /// `edits`, which Crew no longer has, read as auto, never as more.
    pub fn parse(value: &str) -> Self {
        if value.trim() == "full" {
            Self::Full
        } else {
            Self::Auto
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InlineImage {
    pub path: String,
    pub media_type: String,
    pub data: String,
}
