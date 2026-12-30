//! Reading JSON as JavaScript sees it, so that both readers accept the same files
//! and give the same messages.

use serde_json::{Map, Value};

/// A whole number, however it is written: 1.0 is one too.
pub fn integer(value: Option<&Value>) -> Option<i64> {
    let number = value?.as_f64()?;
    (number.fract() == 0.0).then_some(number as i64)
}

pub fn text(value: Option<&Value>) -> Option<&str> {
    value?.as_str().filter(|text| !text.is_empty())
}

pub fn object(value: Option<&Value>) -> Option<&Map<String, Value>> {
    value?.as_object()
}

/// A field that is there and isn't null, false, 0 or empty.
pub fn truthy<'a>(object: &'a Map<String, Value>, field: &str) -> Option<&'a Value> {
    object.get(field).filter(|value| match value {
        Value::Null => false,
        Value::Bool(value) => *value,
        Value::Number(value) => value.as_f64() != Some(0.0),
        Value::String(value) => !value.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    })
}

/// A value for a message.
pub fn show(value: Option<&Value>) -> String {
    match value {
        None => "nothing".into(),
        // JavaScript has one kind of number, and writes whole ones without a point.
        Some(Value::Number(number)) => number.as_f64().map_or(number.to_string(), number_text),
        Some(value) => value.to_string(),
    }
}

/// A number as JavaScript writes it, for the sizes that files hold.
pub fn number_text(number: f64) -> String {
    format!("{number}")
}

/// The first field that isn't one of these.
pub fn unknown_field<'a>(object: &'a Map<String, Value>, known: &[&str]) -> Option<&'a str> {
    object.keys().map(String::as_str).find(|field| !known.contains(field))
}
