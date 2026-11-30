//! When-conditions: a small subset of VS Code's when-clause grammar, evaluated against
//! context keys the kernel and shell publish (`view`, `selection.count`, `item.kind`, …).
//!
//! ```text
//! expr    := or
//! or      := and ("||" and)*
//! and     := unary ("&&" unary)*
//! unary   := "!" unary | cmp
//! cmp     := primary (("==" | "!=" | ">=" | "<=" | ">" | "<" | "in") primary)?
//! primary := key | 'string' | number | true | false | "(" expr ")"
//! key     := [a-zA-Z][a-zA-Z0-9_.-]*
//! ```
//!
//! B1's command registry keeps its `{key: value}` equality objects; they are the `&&` of
//! `key == value` terms and convert one way into this form.
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(transparent)]
pub struct When(pub String);

#[derive(Clone, Debug, PartialEq)]
pub enum Expr {
    Key(String),
    Literal(Value),
    Not(Box<Expr>),
    And(Box<Expr>, Box<Expr>),
    Or(Box<Expr>, Box<Expr>),
    Compare(Box<Expr>, Op, Box<Expr>),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Op {
    Eq,
    Ne,
    Ge,
    Le,
    Gt,
    Lt,
    In,
}

impl When {
    pub fn parse(&self) -> Result<Expr, String> {
        let tokens = tokenize(&self.0)?;
        let mut parser = Parser { tokens, at: 0 };
        let expr = parser.or()?;
        if parser.at != parser.tokens.len() {
            return Err(format!("unexpected token in when-condition: {}", self.0));
        }
        Ok(expr)
    }

    /// Converts B1's equality object (`{"view": "library"}`) into a when-condition.
    pub fn from_equalities(when: &BTreeMap<String, Value>) -> When {
        let terms: Vec<String> = when
            .iter()
            .map(|(key, value)| match value {
                Value::Bool(true) => key.clone(),
                Value::Bool(false) => format!("!{key}"),
                Value::String(s) => format!("{key} == '{}'", s.replace('\'', "\\'")),
                other => format!("{key} == {other}"),
            })
            .collect();
        When(if terms.is_empty() {
            "true".into()
        } else {
            terms.join(" && ")
        })
    }

    /// Evaluates against a flat context (`"selection.count": 2`). Missing keys are null.
    pub fn eval(&self, context: &BTreeMap<String, Value>) -> Result<bool, String> {
        Ok(truthy(&eval(&self.parse()?, context)))
    }
}

fn eval(expr: &Expr, cx: &BTreeMap<String, Value>) -> Value {
    match expr {
        Expr::Key(key) => cx.get(key).cloned().unwrap_or(Value::Null),
        Expr::Literal(value) => value.clone(),
        Expr::Not(inner) => Value::Bool(!truthy(&eval(inner, cx))),
        Expr::And(a, b) => Value::Bool(truthy(&eval(a, cx)) && truthy(&eval(b, cx))),
        Expr::Or(a, b) => Value::Bool(truthy(&eval(a, cx)) || truthy(&eval(b, cx))),
        Expr::Compare(a, op, b) => {
            let (a, b) = (eval(a, cx), eval(b, cx));
            let num = |v: &Value| v.as_f64();
            // Numbers compare by value: the literal `2` parses as 2.0, a context count is 2.
            let same = |a: &Value, b: &Value| match (num(a), num(b)) {
                (Some(x), Some(y)) => x == y,
                _ => a == b,
            };
            Value::Bool(match op {
                Op::Eq => same(&a, &b),
                Op::Ne => !same(&a, &b),
                Op::In => match &b {
                    Value::Array(items) => items.contains(&a),
                    Value::Object(map) => a.as_str().is_some_and(|k| map.contains_key(k)),
                    _ => false,
                },
                Op::Ge | Op::Le | Op::Gt | Op::Lt => match (num(&a), num(&b)) {
                    (Some(a), Some(b)) => match op {
                        Op::Ge => a >= b,
                        Op::Le => a <= b,
                        Op::Gt => a > b,
                        _ => a < b,
                    },
                    _ => false,
                },
            })
        }
    }
}

fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|n| n != 0.0),
        Value::String(s) => !s.is_empty(),
        Value::Array(a) => !a.is_empty(),
        Value::Object(_) => true,
    }
}

#[derive(Clone, Debug, PartialEq)]
enum Token {
    Key(String),
    Str(String),
    Num(f64),
    Sym(&'static str),
}

fn tokenize(src: &str) -> Result<Vec<Token>, String> {
    let chars: Vec<char> = src.chars().collect();
    let (mut out, mut i) = (Vec::new(), 0);
    while i < chars.len() {
        let c = chars[i];
        if c.is_whitespace() {
            i += 1;
            continue;
        }
        let two: String = chars[i..chars.len().min(i + 2)].iter().collect();
        if let Some(sym) = ["&&", "||", "==", "!=", ">=", "<="]
            .into_iter()
            .find(|s| *s == two)
        {
            out.push(Token::Sym(sym));
            i += 2;
        } else if let Some(sym) = ["!", ">", "<", "(", ")"]
            .into_iter()
            .find(|s| s.starts_with(c))
        {
            out.push(Token::Sym(sym));
            i += 1;
        } else if c == '\'' {
            let mut s = String::new();
            i += 1;
            loop {
                match chars.get(i) {
                    None => return Err(format!("unterminated string in when-condition: {src}")),
                    Some('\\') if chars.get(i + 1) == Some(&'\'') => {
                        s.push('\'');
                        i += 2;
                    }
                    Some('\'') => break,
                    Some(ch) => {
                        s.push(*ch);
                        i += 1;
                    }
                }
            }
            i += 1;
            out.push(Token::Str(s));
        } else if c.is_ascii_digit()
            || (c == '-' && chars.get(i + 1).is_some_and(char::is_ascii_digit))
        {
            let start = i;
            i += 1;
            while i < chars.len() && (chars[i].is_ascii_digit() || chars[i] == '.') {
                i += 1;
            }
            let text: String = chars[start..i].iter().collect();
            out.push(Token::Num(
                text.parse().map_err(|_| format!("bad number {text}"))?,
            ));
        } else if c.is_ascii_alphabetic() {
            let start = i;
            while i < chars.len() && (chars[i].is_ascii_alphanumeric() || "_.-".contains(chars[i]))
            {
                i += 1;
            }
            out.push(Token::Key(chars[start..i].iter().collect()));
        } else {
            return Err(format!(
                "unexpected character {c:?} in when-condition: {src}"
            ));
        }
    }
    Ok(out)
}

struct Parser {
    tokens: Vec<Token>,
    at: usize,
}

impl Parser {
    fn eat(&mut self, sym: &str) -> bool {
        let hit = matches!(self.tokens.get(self.at), Some(Token::Sym(s)) if *s == sym)
            || matches!(self.tokens.get(self.at), Some(Token::Key(k)) if k == sym);
        if hit {
            self.at += 1;
        }
        hit
    }
    fn or(&mut self) -> Result<Expr, String> {
        let mut left = self.and()?;
        while self.eat("||") {
            left = Expr::Or(Box::new(left), Box::new(self.and()?));
        }
        Ok(left)
    }
    fn and(&mut self) -> Result<Expr, String> {
        let mut left = self.unary()?;
        while self.eat("&&") {
            left = Expr::And(Box::new(left), Box::new(self.unary()?));
        }
        Ok(left)
    }
    fn unary(&mut self) -> Result<Expr, String> {
        if self.eat("!") {
            return Ok(Expr::Not(Box::new(self.unary()?)));
        }
        let left = self.primary()?;
        for (sym, op) in [
            ("==", Op::Eq),
            ("!=", Op::Ne),
            (">=", Op::Ge),
            ("<=", Op::Le),
            (">", Op::Gt),
            ("<", Op::Lt),
            ("in", Op::In),
        ] {
            if self.eat(sym) {
                return Ok(Expr::Compare(Box::new(left), op, Box::new(self.primary()?)));
            }
        }
        Ok(left)
    }
    fn primary(&mut self) -> Result<Expr, String> {
        let token = self
            .tokens
            .get(self.at)
            .cloned()
            .ok_or("when-condition ends early")?;
        self.at += 1;
        Ok(match token {
            Token::Sym("(") => {
                let inner = self.or()?;
                if !self.eat(")") {
                    return Err("missing ) in when-condition".into());
                }
                inner
            }
            Token::Key(k) if k == "true" => Expr::Literal(Value::Bool(true)),
            Token::Key(k) if k == "false" => Expr::Literal(Value::Bool(false)),
            Token::Key(k) if k == "in" => return Err("`in` needs a left operand".into()),
            Token::Key(k) => Expr::Key(k),
            Token::Str(s) => Expr::Literal(Value::String(s)),
            Token::Num(n) => Expr::Literal(serde_json::json!(n)),
            Token::Sym(s) => return Err(format!("unexpected {s} in when-condition")),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn cx(value: Value) -> BTreeMap<String, Value> {
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn evaluates_context_menu_conditions() {
        let when = When("item.kind == 'source' && item.hasFile && selection.count >= 1".into());
        let yes = cx(json!({"item.kind": "source", "item.hasFile": true, "selection.count": 2}));
        let no = cx(json!({"item.kind": "source", "item.hasFile": false, "selection.count": 2}));
        assert!(when.eval(&yes).unwrap());
        assert!(!when.eval(&no).unwrap());
        let list = When("view in 'library' || !(platform != 'mac')".into());
        assert!(list.eval(&cx(json!({"platform": "mac"}))).unwrap());
    }

    #[test]
    fn rejects_malformed_conditions() {
        for bad in ["", "a &&", "(a", "a == 'x", "a = b", "in x", "a $ b"] {
            assert!(When(bad.into()).parse().is_err(), "{bad}");
        }
    }

    #[test]
    fn converts_b1_equality_objects() {
        let when = When::from_equalities(&cx(json!({"view": "library", "editing": false})));
        assert_eq!(when.0, "!editing && view == 'library'");
        assert!(when.eval(&cx(json!({"view": "library"}))).unwrap());
    }
}
