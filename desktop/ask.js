const $ = (id) => document.getElementById(id);
function element(tag, text) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  return node;
}

/** Asks before something is lost. */
export function sure(title, text, button) {
  const dialog = $('ask');
  const form = dialog.querySelector('form');
  const cancel = element('button', 'Cancel');
  cancel.type = 'button';
  const go = element('button', button);
  const buttons = element('div');
  buttons.append(cancel, go);
  form.replaceChildren(element('h2', title), element('p', text), buttons);
  return new Promise((resolve) => {
    // Answered here and not by the event of closing, which can come when the next question is open already.
    const end = (answer) => {
      dialog.close();
      resolve(answer);
    };
    cancel.onclick = () => end(false);
    form.onsubmit = (event) => {
      event.preventDefault();
      end(true);
    };
    dialog.onclose = () => dialog.open || resolve(false);
    dialog.showModal();
    go.focus();
  });
}

/** Asks for what an action needs. Gives null when the person changes their mind. */
export function ask(title, inputs) {
  const dialog = $('ask');
  const form = dialog.querySelector('form');
  const values = {};
  const fields = inputs.map(({ name, title, placeholder = '', options, many }) => {
    const field = element(many ? 'fieldset' : 'label');
    field.append(element(many ? 'legend' : 'span', title));
    if (many) {
      const boxes = options.map((option) => {
        const line = element('label');
        const box = element('input');
        box.type = 'checkbox';
        box.checked = true;
        line.append(box, option);
        field.append(line);
        return { box, option };
      });
      const read = () => {
        values[name] = boxes
          .filter(({ box }) => box.checked)
          .map(({ option }) => option)
          .join(',');
        boxes[0].box.setCustomValidity(values[name] ? '' : 'Choose at least one');
      };
      field.onchange = read;
      read();
      return field;
    }
    const control = element(options ? 'select' : 'input');
    if (options) control.append(...options.map((option) => new Option(option, option)));
    else {
      control.placeholder = placeholder;
      control.required = true;
      control.pattern = '.*\\S.*';
      control.autocomplete = 'off';
      control.spellcheck = false;
    }
    values[name] = control.value;
    control.oninput = () => (values[name] = options ? control.value : control.value.trim());
    field.append(control);
    return field;
  });
  const cancel = element('button', 'Cancel');
  cancel.type = 'button';
  const buttons = element('div');
  buttons.append(cancel, element('button', 'Start'));
  form.replaceChildren(element('h2', title), ...fields, buttons);
  return new Promise((resolve) => {
    // Answered here and not by the event of closing, which can come when the next question is open already.
    const end = (answer) => {
      dialog.close();
      resolve(answer);
    };
    cancel.onclick = () => end(null);
    form.onsubmit = (event) => {
      event.preventDefault();
      end(values);
    };
    dialog.onclose = () => dialog.open || resolve(null);
    dialog.showModal();
    // The page beside the terminals would cover it.
    window.dispatchEvent(new Event('resize'));
  });
}
