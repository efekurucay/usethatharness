use super::valid;
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

/// What a person is asked before an action runs. `{name}` in its argv stands for the answer.
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Input {
    name: String,
    title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    placeholder: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    options: Vec<String>,
    /// Several options can be chosen. They are passed with commas between them.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    many: bool,
}

pub(super) fn validate(inputs: &[Input], argv: &[String]) -> Result<()> {
    let mut names = BTreeSet::new();
    for input in inputs {
        let slot = format!("{{{}}}", input.name);
        ensure!(
            valid(&input.name)
                && input.name != "row"
                && names.insert(&input.name)
                && !input.title.trim().is_empty(),
            "Inputs need distinct names and a title"
        );
        ensure!(
            !argv[0].contains(&slot) && argv.iter().any(|arg| arg.contains(&slot)),
            "Expected {slot} in the arguments"
        );
        ensure!(
            (!input.many || !input.options.is_empty())
                && input
                    .options
                    .iter()
                    .all(|o| plain(o) && !(input.many && o.contains(','))),
            "Invalid options for {}",
            input.name
        );
    }
    Ok(())
}

/// An answer that starts with a hyphen could be taken as an option of the program.
pub(super) fn plain(value: &str) -> bool {
    !value.trim().is_empty()
        && value.len() <= 1024
        && !value.starts_with('-')
        && !value.chars().any(char::is_control)
}

pub(super) fn fill(inputs: &[Input], argv: &mut [String], given: &[String]) -> Result<()> {
    let mut answers = BTreeMap::new();
    for one in given {
        let (name, value) = one.split_once('=').context("Expected NAME=VALUE")?;
        let input = inputs
            .iter()
            .find(|i| i.name == name)
            .with_context(|| format!("Unknown input: {name}"))?;
        let known = |value: &str| input.options.iter().any(|o| o == value);
        ensure!(
            plain(value)
                && (input.options.is_empty()
                    || if input.many {
                        value.split(',').all(known)
                    } else {
                        known(value)
                    }),
            "Invalid value for {name}"
        );
        ensure!(
            answers.insert(format!("{{{name}}}"), value).is_none(),
            "Duplicate input: {name}"
        );
    }
    for input in inputs {
        ensure!(
            answers.contains_key(&format!("{{{}}}", input.name)),
            "Missing --input {}=VALUE ({})",
            input.name,
            input.title
        );
    }
    for arg in argv {
        // In one pass, so that an answer is never read as a place for another.
        let mut rest = std::mem::take(arg);
        while let Some((at, slot, value)) = answers
            .iter()
            .filter_map(|(slot, value)| rest.find(slot.as_str()).map(|at| (at, slot, value)))
            .min_by_key(|(at, ..)| *at)
        {
            arg.push_str(&rest[..at]);
            arg.push_str(value);
            rest = rest[at + slot.len()..].to_owned();
        }
        arg.push_str(&rest);
    }
    Ok(())
}
