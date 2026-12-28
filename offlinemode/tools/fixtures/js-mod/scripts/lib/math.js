// loaded with require(); keeps state between calls
let calls = 0;
module.exports = {
    twice: x => { calls++; return x * 2; },
    calls: () => calls
};
